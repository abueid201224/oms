import type { Pool } from 'pg';
import type { AuditEntry, AuditOutcome } from '../audit';
import { AuditLog } from '../audit';
import type { Shortage } from '../store';
import type { ReportDataset } from '../reports/dataset';
import type { ErpOutboxEvent, OrderLineItem, SimpleSku, StoreOrder, WarehouseCode } from '../../src/types/catalog';

const iso = (v: Date | string) => new Date(v).toISOString();

/** Audit entries in chain order, as the AuditLog holds them in memory. */
export async function loadAuditEntries(pool: Pool): Promise<AuditEntry[]> {
  const res = await pool.query(
    `SELECT seq, at, actor, role, action, target, outcome, ip, detail, hash, prev_hash
       FROM audit_events ORDER BY seq`
  );
  return res.rows.map((r) => ({
    seq: Number(r.seq),
    at: iso(r.at),
    actor: r.actor,
    role: r.role,
    action: r.action,
    target: r.target,
    outcome: r.outcome as AuditOutcome,
    ip: r.ip,
    detail: r.detail ?? {},
    prevHash: r.prev_hash,
    hash: r.hash,
  }));
}

/**
 * Builds the report dataset from the normalized rows, so reports read the database when it is configured.
 * Only the fields the reports use are populated. SKUs are not normalized, so they come from the caller.
 */
export async function loadReportDataset(pool: Pool, skus: SimpleSku[]): Promise<ReportDataset> {
  const [orders, items, shortages, outbox, audit] = await Promise.all([
    pool.query(
      `SELECT id, customer_id, city, status, payment_method, payment_status, carrier, total_sar,
              credit_charged_sar, created_at, on_hold
         FROM orders ORDER BY created_at, id`
    ),
    pool.query(
      `SELECT order_id, sku, qty, picked_qty, unit_price_sar, warehouse FROM order_items ORDER BY order_id, line_no`
    ),
    pool.query(`SELECT id, order_id, sku, missing_qty, reason, approved_by, approved_at FROM shortages ORDER BY id`),
    pool.query(`SELECT id, order_id, sku, qty, erp_system, status, attempts, created_at, last_error FROM erp_outbox ORDER BY id`),
    loadAuditEntries(pool),
  ]);

  const linesByOrder = new Map<string, OrderLineItem[]>();
  for (const r of items.rows) {
    const list = linesByOrder.get(r.order_id) ?? [];
    list.push({
      sku: r.sku,
      qty: Number(r.qty),
      pickedQty: Number(r.picked_qty),
      unitPriceSar: Number(r.unit_price_sar),
      warehouse: r.warehouse as WarehouseCode,
    } as OrderLineItem);
    linesByOrder.set(r.order_id, list);
  }

  const storeOrders = orders.rows.map(
    (r) =>
      ({
        id: r.id,
        customerId: r.customer_id,
        city: r.city,
        status: r.status,
        paymentMethod: r.payment_method,
        paymentStatus: r.payment_status ?? undefined,
        carrier: r.carrier ?? undefined,
        totalSar: Number(r.total_sar),
        creditChargedSar: Number(r.credit_charged_sar),
        createdAt: iso(r.created_at),
        onHold: Boolean(r.on_hold),
        items: linesByOrder.get(r.id) ?? [],
      }) as unknown as StoreOrder
  );

  const shortageRows = shortages.rows.map(
    (r) =>
      ({
        id: r.id,
        orderId: r.order_id,
        sku: r.sku,
        missingQty: Number(r.missing_qty),
        reason: r.reason,
        approvedBy: r.approved_by,
        approvedAt: iso(r.approved_at),
      }) as Shortage
  );

  const outboxRows = outbox.rows.map(
    (r) =>
      ({
        id: r.id,
        orderId: r.order_id,
        sku: r.sku,
        qty: Number(r.qty),
        erpSystem: r.erp_system,
        status: r.status,
        attempts: Number(r.attempts),
        createdAt: iso(r.created_at),
        lastError: r.last_error ?? undefined,
      }) as unknown as ErpOutboxEvent
  );

  return {
    orders: storeOrders,
    shortages: shortageRows,
    outbox: outboxRows,
    skus,
    audit,
    auditChainOk: new AuditLog(undefined, undefined, undefined, audit).verify().ok,
  };
}
