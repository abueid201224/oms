import type { OrderLineItem, StoreOrder, WarehouseCode } from '../../src/types/catalog';
import { SHORTAGE_REASONS, type Shortage } from '../store';
import type { ReportDataset } from './dataset';
import { type Department, DEPARTMENT_TITLES_AR } from './access';
import type { ReportFilters } from './filters';

export type KpiUnit = 'count' | 'sar' | 'ratio' | 'units' | 'flag';

/** A KPI is measured only when its inputs exist. No target is stated here; targets are set after measurement. */
export interface Kpi {
  key: string;
  labelAr: string;
  unit: KpiUnit;
  value: number | null;
  status: 'measured' | 'not_measured';
  formulaAr: string;
  basisAr: string;
}

export interface ReportTable {
  key: string;
  titleAr: string;
  columns: string[];
  rows: (string | number)[][];
}

export interface DepartmentReport {
  department: Department;
  titleAr: string;
  filters: ReportFilters;
  generatedAt: string;
  notesAr: string[];
  kpis: Kpi[];
  tables: ReportTable[];
}

export const NOT_MEASURED_AR = 'غير مقاس / يُثبت بالقياس الميداني';

const REASON_AR: Record<string, string> = {
  damaged: 'تالف',
  unavailable: 'غير متوفر',
  description_mismatch: 'اختلاف الوصف',
  pricing_issue: 'مشكلة التسعير',
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Returns null when the denominator is zero, which makes the KPI not measured. */
function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : round4(numerator / denominator);
}

function kpi(
  key: string,
  labelAr: string,
  unit: KpiUnit,
  value: number | null,
  formulaAr: string,
  basisAr: string
): Kpi {
  if (value === null) return { key, labelAr, unit, value: null, status: 'not_measured', formulaAr, basisAr: `${basisAr} (لا توجد بيانات كافية)` };
  return { key, labelAr, unit, value, status: 'measured', formulaAr, basisAr };
}

function notMeasured(key: string, labelAr: string, formulaAr: string, basisAr: string): Kpi {
  return { key, labelAr, unit: 'ratio', value: null, status: 'not_measured', formulaAr, basisAr: `${basisAr}. ${NOT_MEASURED_AR}` };
}

interface Scope {
  filters: ReportFilters;
  orders: StoreOrder[];
  live: StoreOrder[];
  orderIds: Set<string>;
  shortages: Shortage[];
  now: string;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

/** Dates are stored as "YYYY-MM-DD HH:mm" (UTC) or ISO strings; both start with the UTC day. */
function inDateRange(day: string, f: ReportFilters): boolean {
  if (f.from && day < f.from) return false;
  if (f.to && day > f.to) return false;
  return true;
}

function orderInScope(o: StoreOrder, f: ReportFilters): boolean {
  if (!inDateRange(dayOf(o.createdAt), f)) return false;
  if (f.status && o.status !== f.status) return false;
  if (f.paymentMethod && o.paymentMethod !== f.paymentMethod) return false;
  if (f.city && o.city !== f.city) return false;
  if (f.carrier && o.carrier !== f.carrier) return false;
  if (f.warehouse && !o.items.some((i) => i.warehouse === f.warehouse)) return false;
  return true;
}

/** With a warehouse filter, item-level figures count only that warehouse's lines. */
function linesOf(o: StoreOrder, f: ReportFilters): OrderLineItem[] {
  return f.warehouse ? o.items.filter((i) => i.warehouse === f.warehouse) : o.items;
}

function sumBy<T>(items: T[], pick: (t: T) => number): number {
  return items.reduce((acc, t) => acc + pick(t), 0);
}

function buildScope(dataset: ReportDataset, filters: ReportFilters, now: string): Scope {
  const orders = dataset.orders.filter((o) => orderInScope(o, filters));
  const orderIds = new Set(orders.map((o) => o.id));
  return {
    filters,
    orders,
    live: orders.filter((o) => o.status !== 'Cancelled'),
    orderIds,
    shortages: dataset.shortages.filter((s) => orderIds.has(s.orderId)),
    now,
  };
}

function salesReport(dataset: ReportDataset, s: Scope): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const revenue = round2(sumBy(s.live, (o) => o.totalSar));
  const cancelled = s.orders.filter((o) => o.status === 'Cancelled').length;
  const units = sumBy(s.live, (o) => sumBy(linesOf(o, s.filters), (i) => i.qty));
  const active = s.orders.filter((o) => ['Pending', 'Processing', 'Shipped'].includes(o.status)).length;

  const byGroup = (keyOf: (o: StoreOrder) => string, title: string, head: string) => {
    const groups = new Map<string, { count: number; revenue: number }>();
    for (const o of s.orders) {
      const g = groups.get(keyOf(o)) ?? { count: 0, revenue: 0 };
      g.count += 1;
      if (o.status !== 'Cancelled') g.revenue += o.totalSar;
      groups.set(keyOf(o), g);
    }
    return {
      key: `by_${head}`,
      titleAr: title,
      columns: [head === 'payment' ? 'طريقة الدفع' : head === 'city' ? 'المدينة' : 'الحالة', 'عدد الطلبات', 'الإيراد (ريال، بدون الملغى)'],
      rows: [...groups.entries()].sort((a, b) => b[1].count - a[1].count).map(([k, g]) => [k, g.count, round2(g.revenue)]),
    } satisfies import('./metrics').ReportTable;
  };

  return {
    kpis: [
      kpi('orders_total', 'إجمالي الطلبات', 'count', s.orders.length, 'عدد الطلبات ضمن الفلاتر', 'جدول الطلبات'),
      kpi('active_orders', 'الطلبات النشطة', 'count', active, 'طلبات بحالة Pending أو Processing أو Shipped', 'حالة الطلب'),
      kpi('revenue_sar', 'الإيراد', 'sar', revenue, 'مجموع إجمالي الطلبات غير الملغاة', 'totalSar لكل طلب'),
      kpi('aov_sar', 'متوسط قيمة الطلب', 'sar', s.live.length ? round2(revenue / s.live.length) : null, 'الإيراد ÷ عدد الطلبات غير الملغاة', 'الطلبات غير الملغاة'),
      kpi('cancel_rate', 'نسبة الإلغاء', 'ratio', ratio(cancelled, s.orders.length), 'الطلبات الملغاة ÷ إجمالي الطلبات', 'حالة Cancelled'),
      kpi('units_sold', 'الوحدات المباعة', 'units', units, 'مجموع كميات السطور في الطلبات غير الملغاة', 'qty لكل سطر'),
    ],
    tables: [
      byGroup((o) => o.paymentMethod, 'الطلبات حسب طريقة الدفع', 'payment'),
      byGroup((o) => o.city, 'الطلبات حسب المدينة', 'city'),
      byGroup((o) => o.status, 'الطلبات حسب الحالة', 'status'),
    ],
  };
}

function warehouseReport(s: Scope): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const shortageOrders = new Set(s.shortages.map((x) => x.orderId));
  const lines = s.live.flatMap((o) => linesOf(o, s.filters));
  const ordered = sumBy(lines, (i) => i.qty);
  const pickedCapped = sumBy(lines, (i) => Math.min(i.pickedQty, i.qty));
  const fullyPicked = (o: StoreOrder) => linesOf(o, s.filters).every((i) => i.pickedQty >= i.qty);
  const perfect = s.live.filter(
    (o) => ['Shipped', 'Completed'].includes(o.status) && fullyPicked(o) && !shortageOrders.has(o.id) && !o.onHold
  );

  const perWarehouse = (['RUH', 'JED', 'DMM'] as WarehouseCode[])
    .filter((w) => !s.filters.warehouse || w === s.filters.warehouse)
    .map((w) => {
      const wl = s.live.flatMap((o) => o.items.filter((i) => i.warehouse === w));
      const req = sumBy(wl, (i) => i.qty);
      const picked = sumBy(wl, (i) => Math.min(i.pickedQty, i.qty));
      return [w, req, picked, ratio(picked, req) ?? 0] as (string | number)[];
    });

  return {
    kpis: [
      kpi('fill_rate', 'نسبة التعبئة', 'ratio', ratio(pickedCapped, ordered), 'مجموع min(المجمّع، المطلوب) ÷ مجموع المطلوب، للطلبات غير الملغاة', 'qty وpickedQty لكل سطر'),
      kpi('fully_picked', 'طلبات مجمّعة بالكامل', 'count', s.live.filter(fullyPicked).length, 'طلبات كل سطورها مجمّعة بكامل الكمية', 'pickedQty ≥ qty'),
      kpi('shipped', 'طلبات مشحونة', 'count', s.orders.filter((o) => ['Shipped', 'Completed'].includes(o.status)).length, 'حالة Shipped أو Completed', 'حالة الطلب'),
      kpi('on_hold', 'طلبات معلقة', 'count', s.orders.filter((o) => o.onHold && o.status !== 'Cancelled').length, 'طلبات بعلامة onHold وغير ملغاة', 'onHold'),
      kpi('awaiting', 'بانتظار التجهيز', 'count', s.orders.filter((o) => o.status === 'Pending').length, 'حالة Pending', 'حالة الطلب'),
      kpi('perfect_order_rate', 'نسبة الطلب المثالي', 'ratio', ratio(perfect.length, s.live.length), 'طلبات مشحونة ومجمّعة بالكامل بلا نواقص وغير معلقة ÷ الطلبات غير الملغاة', 'حالة الطلب وpickedQty والنواقص وonHold'),
      notMeasured('otif', 'التسليم في الموعد والكامل (OTIF)', 'لا تُحسب: تحتاج موعد وعد مسجلاً لكل طلب', 'لا يوجد موعد وعد في بيانات النظام'),
    ],
    tables: [
      {
        key: 'by_warehouse',
        titleAr: 'التعبئة حسب المستودع',
        columns: ['المستودع', 'الوحدات المطلوبة', 'الوحدات المجمّعة', 'نسبة التعبئة'],
        rows: perWarehouse,
      },
    ],
  };
}

function returnsReport(s: Scope): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const returned = s.orders.filter((o) => o.status === 'Returned').length;
  const ordersWithShortage = new Set(s.shortages.map((x) => x.orderId)).size;
  const byReason = SHORTAGE_REASONS.map((reason) => {
    const list = s.shortages.filter((x) => x.reason === reason);
    return [REASON_AR[reason], list.length, sumBy(list, (x) => x.missingQty)] as (string | number)[];
  });
  return {
    kpis: [
      kpi('shortage_count', 'عدد النواقص المعتمدة', 'count', s.shortages.length, 'عدد سجلات النقص المعتمدة على الطلبات ضمن الفلاتر', 'سجلات النواقص'),
      kpi('units_missing', 'الوحدات الناقصة', 'units', sumBy(s.shortages, (x) => x.missingQty), 'مجموع missingQty', 'سجلات النواقص'),
      kpi('shortage_rate', 'نسبة الطلبات التي بها نقص', 'ratio', ratio(ordersWithShortage, s.orders.length), 'الطلبات التي بها نقص ÷ إجمالي الطلبات', 'سجلات النواقص'),
      kpi('return_rate', 'نسبة المرتجع', 'ratio', ratio(returned, s.live.length), 'طلبات Returned ÷ الطلبات غير الملغاة', 'حالة Returned'),
    ],
    tables: [
      {
        key: 'shortage_by_reason',
        titleAr: 'النواقص حسب السبب',
        columns: ['السبب', 'عدد السجلات', 'الوحدات الناقصة'],
        rows: byReason,
      },
    ],
  };
}

function financeReport(s: Scope): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const revenue = round2(sumBy(s.live, (o) => o.totalSar));
  const credit = round2(sumBy(s.live, (o) => o.creditChargedSar ?? 0));
  const groups = new Map<string, number>();
  for (const o of s.live) groups.set(o.paymentMethod, (groups.get(o.paymentMethod) ?? 0) + o.totalSar);
  return {
    kpis: [
      kpi('revenue_sar', 'الإيراد', 'sar', revenue, 'مجموع إجمالي الطلبات غير الملغاة', 'totalSar'),
      kpi('credit_sar', 'المحمّل على الرصيد الآجل', 'sar', credit, 'مجموع creditChargedSar للطلبات غير الملغاة', 'creditChargedSar'),
      kpi('credit_share', 'حصة الرصيد الآجل من الإيراد', 'ratio', ratio(credit, revenue), 'المحمّل على الرصيد الآجل ÷ الإيراد', 'الطلبات غير الملغاة'),
    ],
    tables: [
      {
        key: 'revenue_by_payment',
        titleAr: 'الإيراد حسب طريقة الدفع',
        columns: ['طريقة الدفع', 'الإيراد (ريال)', 'الحصة من الإيراد'],
        rows: [...groups.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => [k, round2(v), ratio(v, revenue) ?? 0]),
      },
    ],
  };
}

function erpReport(dataset: ReportDataset, s: Scope): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const events = dataset.outbox.filter((e) => s.orderIds.has(e.orderId));
  const count = (status: string) => events.filter((e) => e.status === status).length;
  const systems = new Map<string, Record<string, number>>();
  for (const e of events) {
    const row = systems.get(e.erpSystem) ?? { Synced: 0, Pending: 0, Failed: 0 };
    row[e.status] = (row[e.status] ?? 0) + 1;
    systems.set(e.erpSystem, row);
  }
  return {
    kpis: [
      kpi('erp_events', 'أحداث التكامل', 'count', events.length, 'عدد أحداث الصادر للطلبات ضمن الفلاتر', 'erp_outbox'),
      kpi('erp_failed', 'أحداث فاشلة', 'count', count('Failed'), 'حالة Failed', 'erp_outbox'),
      kpi('erp_failure_rate', 'نسبة الفشل', 'ratio', ratio(count('Failed'), events.length), 'أحداث Failed ÷ إجمالي الأحداث', 'erp_outbox'),
    ],
    tables: [
      {
        key: 'erp_by_system',
        titleAr: 'حالة المزامنة حسب النظام',
        columns: ['النظام', 'الإجمالي', 'متزامن', 'معلّق', 'فاشل'],
        rows: [...systems.entries()].map(([sys, r]) => [sys, r.Synced + r.Pending + r.Failed, r.Synced, r.Pending, r.Failed]),
      },
    ],
  };
}

function inventoryReport(dataset: ReportDataset, filters: ReportFilters): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const stockOf = (sku: ReportDataset['skus'][number]) =>
    filters.warehouse ? sku.stock[filters.warehouse] ?? 0 : sku.stock.RUH + sku.stock.JED + sku.stock.DMM;
  const units = sumBy(dataset.skus, stockOf);
  return {
    kpis: [
      kpi('stock_units', 'الوحدات في المخزون', 'units', units, 'مجموع المخزون الحالي (لقطة)', 'stock لكل SKU'),
      kpi('zero_stock_skus', 'أصناف بلا مخزون', 'count', dataset.skus.filter((x) => stockOf(x) === 0).length, 'SKU مخزونه صفر في النطاق', 'stock'),
      kpi('stock_value_sar', 'قيمة المخزون بالتكلفة', 'sar', round2(sumBy(dataset.skus, (x) => x.costSar * stockOf(x))), 'مجموع costSar × المخزون (لقطة)', 'costSar وstock'),
      notMeasured('inventory_accuracy', 'دقة المخزون', 'لا تُحسب إلا بعد الجرد الميداني ومقارنته بالنظام', 'لم يُجرَ جرد ميداني مسجل'),
    ],
    tables: [
      {
        key: 'stock_by_warehouse',
        titleAr: 'المخزون حسب المستودع',
        columns: ['المستودع', 'الوحدات', 'أصناف بلا مخزون'],
        rows: (['RUH', 'JED', 'DMM'] as WarehouseCode[])
          .filter((w) => !filters.warehouse || w === filters.warehouse)
          .map((w) => [w, sumBy(dataset.skus, (x) => x.stock[w] ?? 0), dataset.skus.filter((x) => (x.stock[w] ?? 0) === 0).length]),
      },
    ],
  };
}

function complianceReport(dataset: ReportDataset, filters: ReportFilters): Pick<DepartmentReport, 'kpis' | 'tables'> {
  const events = dataset.audit.filter((e) => inDateRange(dayOf(e.at), filters));
  const actions = new Map<string, { total: number; denied: number; failed: number }>();
  for (const e of events) {
    const a = actions.get(e.action) ?? { total: 0, denied: 0, failed: 0 };
    a.total += 1;
    if (e.outcome === 'denied') a.denied += 1;
    if (e.outcome === 'failed') a.failed += 1;
    actions.set(e.action, a);
  }
  return {
    kpis: [
      kpi('audit_events', 'أحداث التدقيق', 'count', events.length, 'عدد أحداث السجل ضمن نطاق التاريخ', 'سجل التدقيق'),
      kpi('denied_events', 'محاولات مرفوضة', 'count', events.filter((e) => e.outcome === 'denied').length, 'outcome = denied', 'سجل التدقيق'),
      kpi('login_failures', 'محاولات دخول فاشلة', 'count', events.filter((e) => e.action === 'auth.login' && e.outcome !== 'ok').length, 'auth.login بنتيجة غير ناجحة', 'سجل التدقيق'),
      kpi('audit_chain_ok', 'سلامة سلسلة السجل', 'flag', dataset.auditChainOk ? 1 : 0, 'القيمة 1 تعني أن كل التجزئات متسلسلة بلا عبث عند إعداد التقرير', 'AuditLog.verify'),
    ],
    tables: [
      {
        key: 'audit_by_action',
        titleAr: 'الأحداث حسب الإجراء',
        columns: ['الإجراء', 'الإجمالي', 'مرفوض', 'فاشل'],
        rows: [...actions.entries()].sort((a, b) => b[1].total - a[1].total).map(([k, a]) => [k, a.total, a.denied, a.failed]),
      },
    ],
  };
}

/** Builds one department's report. Pure: the same dataset, filters and clock give the same output. */
export function buildDepartmentReport(
  department: Department,
  dataset: ReportDataset,
  filters: ReportFilters,
  now: Date = new Date()
): DepartmentReport {
  const generatedAt = now.toISOString();
  const scope = buildScope(dataset, filters, generatedAt);
  const notesAr: string[] = [];
  if (filters.warehouse) notesAr.push('عند اختيار مستودع، تُحسب مؤشرات السطور على سطور ذلك المستودع فقط، بينما الإيراد والعدد يشملان الطلب كاملاً.');
  if (department === 'inventory') notesAr.push('مؤشرات المخزون لقطة حالية ولا تتأثر بنطاق التاريخ.');

  let body: Pick<DepartmentReport, 'kpis' | 'tables'>;
  switch (department) {
    case 'sales':
      body = salesReport(dataset, scope);
      break;
    case 'warehouse':
      body = warehouseReport(scope);
      break;
    case 'returns':
      body = returnsReport(scope);
      break;
    case 'finance':
      body = financeReport(scope);
      break;
    case 'erp':
      body = erpReport(dataset, scope);
      break;
    case 'inventory':
      body = inventoryReport(dataset, filters);
      break;
    case 'compliance':
      body = complianceReport(dataset, filters);
      break;
  }
  return { department, titleAr: DEPARTMENT_TITLES_AR[department], filters, generatedAt, notesAr, ...body };
}
