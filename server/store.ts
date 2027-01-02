import { buildOutboxEventsForOrder } from '../src/services/erp/erpMiddleware';
import { reserveStock } from '../src/services/inventory/reserveStock';
import { applyPickScan } from '../src/services/fulfillment/scan';
import {
  CartItem,
  ErpOutboxEvent,
  ErpSystem,
  OrderLineItem,
  PaymentMethod,
  SimpleSku,
  StoreOrder,
  WarehouseCode,
} from '../src/types/catalog';
import {
  createInitialErpOutbox,
  createInitialOrders,
  generate1000Skus,
} from '../src/data/catalogSeeder';
import { checkGates, firstBlocking, GateContext, GatedAction } from './gates';
import { retryErpQueue } from '../src/services/erp/erpMiddleware';
import type { JobResult } from './jobs';
import { deliverPending, ErpDeliveryConfig, FetchLike } from './erpDispatcher';

export const SHORTAGE_REASONS = ['damaged', 'unavailable', 'description_mismatch', 'pricing_issue'] as const;
export type ShortageReason = (typeof SHORTAGE_REASONS)[number];

export interface Shortage {
  id: string;
  orderId: string;
  sku: string;
  missingQty: number;
  reason: ShortageReason;
  approvedBy: string;
  approvedAt: string;
}

export interface QueuedNotification {
  id: string;
  /** Recipient role. The customer is reached through the order contact, so no address is stored here. */
  to: 'returns_specialist' | 'customer';
  orderId: string;
  shortageId: string;
  status: 'queued';
  createdAt: string;
}

export type StoreResult<T = undefined> = { ok: true; value: T } | { ok: false; code: string; message: string };

export interface OrderInput {
  customerName: string;
  phone: string;
  city: string;
  paymentMethod: PaymentMethod;
  cart: CartItem[];
}

const PAYMENTS: PaymentMethod[] = ['مدى', 'Apple Pay', 'Tabby', 'Tamara', 'COD'];

function preferredWarehouse(city: string): WarehouseCode {
  if (city.includes('جدة') || city.includes('مكة')) return 'JED';
  if (city.includes('الدمام') || city.includes('الخبر')) return 'DMM';
  return 'RUH';
}

export class OmsStore {
  skus: SimpleSku[];
  /** Keyed by order id; Map keeps insertion order and gives O(1) lookups. */
  private orderMap = new Map<string, StoreOrder>();
  /** Append-only; ERP events are never removed by this store. */
  private outboxList: ErpOutboxEvent[] = [];
  shortages: Shortage[] = [];
  notifications: QueuedNotification[] = [];
  erpSystem: ErpSystem = 'Oracle Fusion';
  erpOffline = false;
  private seq = 0;

  constructor(seed?: { skus: SimpleSku[]; orders: StoreOrder[]; outbox: ErpOutboxEvent[] }) {
    if (seed) {
      this.skus = seed.skus;
      for (const o of seed.orders) this.orderMap.set(o.id, o);
      this.outboxList = [...seed.outbox];
    } else {
      this.skus = generate1000Skus();
      const initial = createInitialOrders(this.skus);
      for (const o of initial) this.orderMap.set(o.id, o);
      this.outboxList = createInitialErpOutbox(initial);
    }
  }

  /** Oldest first. */
  get orders(): StoreOrder[] {
    return Array.from(this.orderMap.values());
  }

  get outbox(): ErpOutboxEvent[] {
    return this.outboxList;
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.seq}`;
  }

  placeOrder(input: OrderInput, now = new Date()): StoreResult<StoreOrder> {
    if (!Array.isArray(input.cart) || input.cart.length === 0) {
      return { ok: false, code: 'empty_cart', message: 'السلة فارغة: أضف صنفاً واحداً على الأقل.' };
    }
    if (!input.customerName?.trim() || !input.phone?.trim() || !input.city?.trim()) {
      return { ok: false, code: 'invalid_customer', message: 'اسم العميل والجوال والمدينة مطلوبة.' };
    }
    if (!PAYMENTS.includes(input.paymentMethod)) {
      return { ok: false, code: 'invalid_payment', message: 'طريقة الدفع غير مدعومة.' };
    }
    const reserved = reserveStock(this.skus, input.cart, preferredWarehouse(input.city));
    if (!reserved.ok) return { ok: false, code: 'oversell', message: reserved.message };

    const items: OrderLineItem[] = reserved.lines.map((line) => {
      const src = this.skus.find((s) => s.sku === line.sku)!;
      return {
        sku: src.sku,
        barcode: src.barcode,
        modelName: src.modelName,
        colorName: src.colorName,
        size: src.size,
        qty: line.qty,
        pickedQty: 0,
        unitPriceSar: src.priceSar,
        warehouse: line.warehouse,
      };
    });

    let number = 100500 + (this.orderMap.size * 7 + this.seq) % 899400;
    while (this.orderMap.has(`MAG-${number}`)) number += 1;
    const orderId = `MAG-${number}`;
    const nowStr = now.toISOString().slice(0, 16).replace('T', ' ');
    const order: StoreOrder = {
      id: orderId,
      customerId: `CUST-${number % 1000}`,
      customerName: input.customerName.trim(),
      phone: input.phone.trim(),
      city: input.city.trim(),
      status: 'Pending',
      paymentMethod: input.paymentMethod,
      totalSar: items.reduce((sum, l) => sum + l.qty * l.unitPriceSar, 0),
      carrier: input.city.includes('جدة') ? 'Aramex' : 'SMSA',
      awbNumber: `AWB-${number * 13}`,
      invoiceNumber: `INV-2026-${orderId.slice(-3)}`,
      createdAt: nowStr,
      items,
    };

    this.skus = reserved.skus;
    this.orderMap.set(order.id, order);
    for (const event of buildOutboxEventsForOrder(order, this.erpSystem, this.erpOffline)) this.outboxList.push(event);
    return { ok: true, value: order };
  }

  scan(orderId: string, barcode: string): StoreResult<{ message: string; order: StoreOrder }> {
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    const res = applyPickScan(order, barcode);
    if (!res.ok) return { ok: false, code: 'scan_rejected', message: res.message };
    this.orderMap.set(orderId, res.order);
    return { ok: true, value: { message: res.message, order: res.order } };
  }

  /**
   * Partial shipment: reduces the ordered quantity of one line by the missing amount,
   * recomputes the order total, and queues the returns and customer notices.
   * Stock is not restocked: the unit was reserved at checkout and is handled by the returns / inventory count process.
   */
  approveShortage(
    orderId: string,
    sku: string,
    missingQty: number,
    reason: string,
    approvedBy: string,
    now = new Date()
  ): StoreResult<Shortage> {
    if (!(SHORTAGE_REASONS as readonly string[]).includes(reason)) {
      return { ok: false, code: 'invalid_reason', message: 'سبب النقص غير مدرج في القائمة المعتمدة.' };
    }
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    const line = order.items.find((it) => it.sku === sku);
    if (!line) return { ok: false, code: 'not_found', message: 'الصنف غير موجود في الطلب.' };
    const remaining = line.qty - line.pickedQty;
    if (!Number.isInteger(missingQty) || missingQty < 1 || missingQty > remaining) {
      return {
        ok: false,
        code: 'invalid_qty',
        message: `الكمية الناقصة يجب أن تكون عدداً صحيحاً بين 1 و${remaining}.`,
      };
    }

    const shortage: Shortage = {
      id: this.nextId('SHT'),
      orderId,
      sku,
      missingQty,
      reason: reason as ShortageReason,
      approvedBy,
      approvedAt: now.toISOString(),
    };
    const items = order.items.map((it) => (it.sku === sku ? { ...it, qty: it.qty - missingQty } : it));
    this.orderMap.set(orderId, { ...order, items, totalSar: items.reduce((s, l) => s + l.qty * l.unitPriceSar, 0) });
    this.shortages.push(shortage);
    const createdAt = now.toISOString();
    this.notifications.push(
      { id: this.nextId('NTF'), to: 'returns_specialist', orderId, shortageId: shortage.id, status: 'queued', createdAt },
      { id: this.nextId('NTF'), to: 'customer', orderId, shortageId: shortage.id, status: 'queued', createdAt }
    );
    return { ok: true, value: shortage };
  }

  /** Runs the validation gates for one action. Returns the order when every blocking gate passes. */
  private gated(orderId: string, action: GatedAction, ctx: GateContext): StoreResult<StoreOrder> {
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    const block = firstBlocking(checkGates(order, action, ctx));
    if (block) return { ok: false, code: block.code, message: block.message };
    return { ok: true, value: order };
  }

  hold(orderId: string, ctx: GateContext, unhold = false): StoreResult<StoreOrder> {
    const g = this.gated(orderId, unhold ? 'unhold' : 'hold', ctx);
    if (!g.ok) return g;
    const updated: StoreOrder = { ...g.value, onHold: !unhold };
    this.orderMap.set(orderId, updated);
    return { ok: true, value: updated };
  }

  /** Cancels an order and returns its unpicked units to the warehouse they were reserved from. */
  cancel(orderId: string, reason: string, actor: string, ctx: GateContext, now = new Date()): StoreResult<StoreOrder> {
    if (!reason?.trim()) return { ok: false, code: 'reason_required', message: 'سبب الإلغاء مطلوب.' };
    const g = this.gated(orderId, 'cancel', ctx);
    if (!g.ok) return g;
    const order = g.value;
    let skus = this.skus;
    for (const it of order.items) {
      const back = it.qty - it.pickedQty;
      if (back <= 0) continue;
      skus = skus.map((s) =>
        s.sku === it.sku ? { ...s, stock: { ...s.stock, [it.warehouse]: s.stock[it.warehouse] + back } } : s
      );
    }
    this.skus = skus;
    const updated: StoreOrder = {
      ...order,
      status: 'Cancelled',
      cancelled: { reason: reason.trim(), by: actor, at: now.toISOString() },
    };
    this.orderMap.set(orderId, updated);
    return { ok: true, value: updated };
  }

  /** One order of a shipping job. Already-shipped orders are skipped, so a re-run never ships twice. */
  shipOne(orderId: string, carrier: string, ctx: GateContext): JobResult {
    const order = this.orderMap.get(orderId);
    if (!order) return { orderId, status: 'failed', code: 'not_found', message: 'الطلب غير موجود.' };
    if (order.shippingStatus) return { orderId, status: 'skipped', code: 'already_shipped', message: 'الطلب مشحون مسبقاً.' };
    const g = this.gated(orderId, 'ship', ctx);
    if (!g.ok) return { orderId, status: 'failed', code: g.code, message: g.message };
    const shippingStatus = carrier + ' - Ready For Delivery';
    const status = g.value.status === 'Pending' ? 'Processing' : g.value.status;
    this.orderMap.set(orderId, { ...g.value, status, shippingCarrier: carrier, shippingStatus });
    return { orderId, status: 'ok', message: shippingStatus };
  }

  /** One order of a label job. Reprinting is allowed; the flag records that a label was produced. */
  printLabelOne(orderId: string, ctx: GateContext): JobResult {
    const g = this.gated(orderId, 'print_label', ctx);
    if (!g.ok) return { orderId, status: 'failed', code: g.code, message: g.message };
    this.orderMap.set(orderId, { ...g.value, labelPrinted: true });
    return { orderId, status: 'ok', message: 'LBL-' + g.value.awbNumber };
  }

  /** Retries failed ERP events. Events are updated in place; none are removed. */
  retryErp(): { recoveredCount: number; stillFailed: number } {
    const { updated, recoveredCount } = retryErpQueue(this.outboxList, this.erpOffline);
    this.outboxList = updated;
    return { recoveredCount, stillFailed: updated.filter((e) => e.status !== 'Synced').length };
  }

  /** One page of orders, newest first. Page size is capped by the caller. */
  ordersPage(offset: number, limit: number): { total: number; orders: StoreOrder[] } {
    const newestFirst = this.orders.reverse();
    return { total: newestFirst.length, orders: newestFirst.slice(offset, offset + limit) };
  }

  /** Everything that must survive a restart. Jobs and users are saved by their own files. */
  exportState() {
    return {
      version: 1,
      skus: this.skus,
      orders: Array.from(this.orderMap.values()),
      outbox: this.outboxList,
      shortages: this.shortages,
      notifications: this.notifications,
      erpSystem: this.erpSystem,
      erpOffline: this.erpOffline,
      seq: this.seq,
    };
  }

  importState(state: unknown): void {
    const s = state as Record<string, unknown>;
    const arrays = ['skus', 'orders', 'outbox', 'shortages', 'notifications'] as const;
    if (!s || s.version !== 1 || arrays.some((k) => !Array.isArray(s[k]))) throw new Error('invalid_state_file');
    this.skus = s.skus as SimpleSku[];
    this.orderMap = new Map((s.orders as StoreOrder[]).map((o) => [o.id, o]));
    this.outboxList = s.outbox as ErpOutboxEvent[];
    this.shortages = s.shortages as Shortage[];
    this.notifications = s.notifications as QueuedNotification[];
    this.erpSystem = (s.erpSystem as ErpSystem) ?? this.erpSystem;
    this.erpOffline = s.erpOffline === true;
    this.seq = typeof s.seq === 'number' ? s.seq : 0;
  }

  /** Sends pending events to the ERP webhook when one is configured; otherwise behaves like retryErp(). */
  async deliverErp(
    cfg: ErpDeliveryConfig,
    fetchImpl?: FetchLike
  ): Promise<{ mode: 'live' | 'simulated'; recoveredCount: number; stillFailed: number }> {
    const outcome = await deliverPending(this.outboxList, cfg, fetchImpl);
    if (outcome.mode === 'simulated') return { mode: 'simulated', ...this.retryErp() };
    this.outboxList = outcome.events;
    return { mode: 'live', recoveredCount: outcome.delivered, stillFailed: outcome.failed };
  }

  snapshot() {
    return {
      skus: this.skus,
      // Newest first for the UI.
      orders: this.orders.reverse(),
      outbox: [...this.outboxList].reverse(),
      erpSystem: this.erpSystem,
      shortages: this.shortages,
      notifications: this.notifications,
    };
  }
}
