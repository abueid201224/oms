import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ErpOutboxEvent, OrderLineItem, SimpleSku, StoreOrder } from '../../src/types/catalog';
import type { AuditEntry } from '../audit';
import type { Shortage } from '../store';
import type { ReportDataset } from '../reports/dataset';
import { parseFilters } from '../reports/filters';
import { buildDepartmentReport } from '../reports/metrics';
import { canViewDepartment, departmentsFor } from '../reports/access';
import { csvCell, reportToCsv } from '../reports/csv';

const line = (o: Partial<OrderLineItem>): OrderLineItem =>
  ({ sku: 'S', barcode: '', modelName: '', colorName: '', size: '', unitPriceSar: 0, warehouse: 'RUH', pickedQty: 0, qty: 0, ...o }) as OrderLineItem;

const order = (o: Partial<StoreOrder> & { id: string }): StoreOrder =>
  ({ customerId: 'C', customerName: '', phone: '', city: 'الرياض', status: 'Pending', paymentMethod: 'مدى', totalSar: 0,
     carrier: 'Aramex', awbNumber: '', invoiceNumber: '', createdAt: '2026-12-31 10:15', items: [], ...o }) as StoreOrder;

// Hand-computed fixture:
//  O1 Completed, 100 SAR, RUH 2/2 units, مدى, الرياض, created 2026-12-31
//  O2 Cancelled, 200 SAR, JED 0/4 units, COD, جدة, created 2027-01-01
//  O3 Returned, 60 SAR, RUH 3/3 units, credit 20 SAR, مدى, الرياض, created 2027-01-02
const orders: StoreOrder[] = [
  order({ id: 'O1', status: 'Completed', totalSar: 100, createdAt: '2026-12-31 10:15',
    items: [line({ sku: 'A', qty: 2, pickedQty: 2, warehouse: 'RUH' })] }),
  order({ id: 'O2', status: 'Cancelled', totalSar: 200, paymentMethod: 'COD', city: 'جدة', createdAt: '2027-01-01 09:00',
    items: [line({ sku: 'B', qty: 4, pickedQty: 0, warehouse: 'JED' })] }),
  order({ id: 'O3', status: 'Returned', totalSar: 60, creditChargedSar: 20, createdAt: '2027-01-02T08:00:00.000Z',
    items: [line({ sku: 'A', qty: 3, pickedQty: 3, warehouse: 'RUH' })] }),
];
const shortages: Shortage[] = [
  { id: 'SH1', orderId: 'O3', sku: 'A', missingQty: 1, reason: 'damaged', approvedBy: 'op', approvedAt: '2027-01-02T09:00:00.000Z' },
];
const outbox: ErpOutboxEvent[] = [
  { id: 'E1', orderId: 'O1', sku: 'A', qty: 2, erpSystem: 'Oracle Fusion', dispensingOrderId: 'D1', idempotencyKey: 'k1', status: 'Synced', attempts: 1, createdAt: '' },
  { id: 'E2', orderId: 'O2', sku: 'B', qty: 4, erpSystem: 'Oracle Fusion', dispensingOrderId: 'D2', idempotencyKey: 'k2', status: 'Failed', attempts: 3, createdAt: '' },
  { id: 'E3', orderId: 'O3', sku: 'A', qty: 3, erpSystem: 'SAP S/4HANA', dispensingOrderId: 'D3', idempotencyKey: 'k3', status: 'Pending', attempts: 0, createdAt: '' },
];
const skus = [
  { sku: 'S1', costSar: 10, stock: { RUH: 0, JED: 5, DMM: 0 } },
  { sku: 'S2', costSar: 4, stock: { RUH: 3, JED: 0, DMM: 0 } },
] as unknown as SimpleSku[];
const audit = [
  { seq: 1, at: '2026-12-31T10:00:00.000Z', actor: 'x', role: 'admin', action: 'auth.login', target: 'x', outcome: 'failed', ip: '', detail: {}, prevHash: '', hash: '' },
  { seq: 2, at: '2027-01-02T10:00:00.000Z', actor: 'op', role: 'operator', action: 'orders.ship', target: 'O1', outcome: 'denied', ip: '', detail: {}, prevHash: '', hash: '' },
  { seq: 3, at: '2027-01-02T11:00:00.000Z', actor: 'admin', role: 'admin', action: 'auth.login', target: 'admin', outcome: 'ok', ip: '', detail: {}, prevHash: '', hash: '' },
] as AuditEntry[];

const dataset: ReportDataset = { orders, shortages, outbox, skus, audit, auditChainOk: true };
const now = new Date('2027-01-03T00:00:00.000Z');
const kpi = (r: ReturnType<typeof buildDepartmentReport>, key: string) => {
  const k = r.kpis.find((x) => x.key === key);
  assert.ok(k, `missing KPI ${key}`);
  return k;
};

test('filters: valid input passes and empty values are absent', () => {
  const r = parseFilters({ from: '2026-12-31', to: '2027-01-02', warehouse: 'RUH', city: '  ', status: undefined });
  assert.deepEqual(r, { ok: true, value: { from: '2026-12-31', to: '2027-01-02', warehouse: 'RUH' } });
});

test('filters: impossible dates, reversed ranges and unknown enums are rejected, not ignored', () => {
  assert.equal(parseFilters({ from: '2027-02-30' }).ok, false);
  assert.equal(parseFilters({ from: '2027-01-05', to: '2027-01-01' }).ok, false);
  assert.equal(parseFilters({ warehouse: 'XYZ' }).ok, false);
  assert.equal(parseFilters({ status: 'Lost' }).ok, false);
  assert.equal(parseFilters({ city: 'Riyadh"; DROP' }).ok, false);
});

test('access: admin and warehouse manager see all departments; operator sees only warehouse', () => {
  assert.equal(departmentsFor('admin').length, 7);
  assert.equal(departmentsFor('warehouse_manager').length, 7);
  assert.deepEqual(departmentsFor('operator'), ['warehouse']);
  assert.equal(canViewDepartment('accountant', 'returns'), false);
  assert.equal(canViewDepartment('accountant', 'finance'), true);
  assert.equal(canViewDepartment('sales', 'erp'), false);
});

test('sales: revenue excludes cancelled orders; AOV and cancel rate computed by hand', () => {
  const r = buildDepartmentReport('sales', dataset, {}, now);
  assert.equal(kpi(r, 'orders_total').value, 3);
  assert.equal(kpi(r, 'revenue_sar').value, 160);
  assert.equal(kpi(r, 'aov_sar').value, 80);
  assert.equal(kpi(r, 'cancel_rate').value, 0.3333);
  assert.equal(kpi(r, 'units_sold').value, 5);
  assert.equal(kpi(r, 'active_orders').value, 0);
});

test('warehouse: fill rate, perfect-order rate and OTIF left unmeasured', () => {
  const r = buildDepartmentReport('warehouse', dataset, {}, now);
  assert.equal(kpi(r, 'fill_rate').value, 1);
  assert.equal(kpi(r, 'fully_picked').value, 2);
  assert.equal(kpi(r, 'shipped').value, 1);
  assert.equal(kpi(r, 'perfect_order_rate').value, 0.5);
  const otif = kpi(r, 'otif');
  assert.equal(otif.status, 'not_measured');
  assert.equal(otif.value, null);
});

test('returns: shortage rate, return rate and reason breakdown', () => {
  const r = buildDepartmentReport('returns', dataset, {}, now);
  assert.equal(kpi(r, 'shortage_count').value, 1);
  assert.equal(kpi(r, 'units_missing').value, 1);
  assert.equal(kpi(r, 'shortage_rate').value, 0.3333);
  assert.equal(kpi(r, 'return_rate').value, 0.5);
  const reasons = r.tables.find((t) => t.key === 'shortage_by_reason')!;
  assert.deepEqual(reasons.rows.find((row) => row[0] === 'تالف'), ['تالف', 1, 1]);
});

test('finance: credit share of revenue', () => {
  const r = buildDepartmentReport('finance', dataset, {}, now);
  assert.equal(kpi(r, 'credit_sar').value, 20);
  assert.equal(kpi(r, 'credit_share').value, 0.125);
});

test('erp: failure rate over outbox events of in-scope orders', () => {
  const r = buildDepartmentReport('erp', dataset, {}, now);
  assert.equal(kpi(r, 'erp_events').value, 3);
  assert.equal(kpi(r, 'erp_failure_rate').value, 0.3333);
});

test('inventory: totals, zero-stock SKUs and warehouse filter; accuracy not measured', () => {
  const all = buildDepartmentReport('inventory', dataset, {}, now);
  assert.equal(kpi(all, 'stock_units').value, 8);
  assert.equal(kpi(all, 'zero_stock_skus').value, 0);
  assert.equal(kpi(all, 'stock_value_sar').value, 62);
  assert.equal(kpi(all, 'inventory_accuracy').status, 'not_measured');
  const ruh = buildDepartmentReport('inventory', dataset, { warehouse: 'RUH' }, now);
  assert.equal(kpi(ruh, 'stock_units').value, 3);
  assert.equal(kpi(ruh, 'zero_stock_skus').value, 1);
});

test('compliance: date range narrows events; login failures and chain flag', () => {
  const all = buildDepartmentReport('compliance', dataset, {}, now);
  assert.equal(kpi(all, 'audit_events').value, 3);
  assert.equal(kpi(all, 'denied_events').value, 1);
  assert.equal(kpi(all, 'login_failures').value, 1);
  assert.equal(kpi(all, 'audit_chain_ok').value, 1);
  const since = buildDepartmentReport('compliance', dataset, { from: '2027-01-01' }, now);
  assert.equal(kpi(since, 'audit_events').value, 2);
  assert.equal(kpi(since, 'login_failures').value, 0);
});

test('empty denominators become not measured instead of zero or NaN', () => {
  const empty: ReportDataset = { orders: [], shortages: [], outbox: [], skus: [], audit: [], auditChainOk: true };
  const r = buildDepartmentReport('sales', empty, {}, now);
  assert.equal(kpi(r, 'aov_sar').status, 'not_measured');
  assert.equal(kpi(r, 'cancel_rate').value, null);
});

test('csv: BOM, formula-injection guard and quoting', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell(-5), '-5');
  const text = reportToCsv(buildDepartmentReport('erp', dataset, {}, now));
  assert.equal(text.charCodeAt(0), 0xfeff);
  assert.ok(text.includes('نسبة الفشل'));
});
