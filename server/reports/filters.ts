import type { OrderStatus, PaymentMethod, WarehouseCode } from '../../src/types/catalog';

export const WAREHOUSES: readonly WarehouseCode[] = ['RUH', 'JED', 'DMM'];
export const ORDER_STATUSES: readonly OrderStatus[] = ['Pending', 'Processing', 'Shipped', 'Completed', 'Returned', 'Cancelled'];
export const PAYMENT_METHODS: readonly PaymentMethod[] = ['مدى', 'Apple Pay', 'Tabby', 'Tamara', 'COD', 'رصيد آجل'];
export const ORDER_CARRIERS = ['SMSA', 'Aramex', 'AJEX', 'SPL'] as const;
export type OrderCarrier = (typeof ORDER_CARRIERS)[number];

export interface ReportFilters {
  /** Inclusive start day, YYYY-MM-DD (UTC day of the order or event). */
  from?: string;
  /** Inclusive end day, YYYY-MM-DD. */
  to?: string;
  warehouse?: WarehouseCode;
  status?: OrderStatus;
  paymentMethod?: PaymentMethod;
  city?: string;
  carrier?: OrderCarrier;
}

export type FilterResult =
  | { ok: true; value: ReportFilters }
  | { ok: false; code: 'invalid_filter'; field: string; message: string };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// Rejects characters that have no place in a city name, such as control characters or quotes.
const CITY_RE = /^[\p{L}\p{N} .'-]{1,60}$/u;

function isRealDay(value: string): boolean {
  if (!DAY_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function fail(field: string, message: string): FilterResult {
  return { ok: false, code: 'invalid_filter', field, message };
}

/** Validates query-string filters. Empty values count as absent. Unknown values are rejected, never ignored. */
export function parseFilters(input: Record<string, string | undefined>): FilterResult {
  const value: ReportFilters = {};
  const pick = (key: string): string | undefined => {
    const raw = input[key];
    if (raw === undefined) return undefined;
    const trimmed = raw.trim();
    return trimmed === '' ? undefined : trimmed;
  };

  const from = pick('from');
  const to = pick('to');
  if (from !== undefined) {
    if (!isRealDay(from)) return fail('from', 'تاريخ البداية يجب أن يكون YYYY-MM-DD صالحاً.');
    value.from = from;
  }
  if (to !== undefined) {
    if (!isRealDay(to)) return fail('to', 'تاريخ النهاية يجب أن يكون YYYY-MM-DD صالحاً.');
    value.to = to;
  }
  if (value.from && value.to && value.from > value.to) {
    return fail('to', 'تاريخ النهاية يسبق تاريخ البداية.');
  }

  const warehouse = pick('warehouse');
  if (warehouse !== undefined) {
    if (!WAREHOUSES.includes(warehouse as WarehouseCode)) return fail('warehouse', 'المستودع غير معروف.');
    value.warehouse = warehouse as WarehouseCode;
  }
  const status = pick('status');
  if (status !== undefined) {
    if (!ORDER_STATUSES.includes(status as OrderStatus)) return fail('status', 'حالة الطلب غير معروفة.');
    value.status = status as OrderStatus;
  }
  const paymentMethod = pick('paymentMethod');
  if (paymentMethod !== undefined) {
    if (!PAYMENT_METHODS.includes(paymentMethod as PaymentMethod)) return fail('paymentMethod', 'طريقة الدفع غير معروفة.');
    value.paymentMethod = paymentMethod as PaymentMethod;
  }
  const carrier = pick('carrier');
  if (carrier !== undefined) {
    if (!ORDER_CARRIERS.includes(carrier as OrderCarrier)) return fail('carrier', 'شركة الشحن غير معروفة.');
    value.carrier = carrier as OrderCarrier;
  }
  const city = pick('city');
  if (city !== undefined) {
    if (!CITY_RE.test(city)) return fail('city', 'اسم المدينة يحتوي على حروف غير مسموحة.');
    value.city = city;
  }
  return { ok: true, value };
}
