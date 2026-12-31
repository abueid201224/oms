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
