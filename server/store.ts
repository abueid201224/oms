import { buildOutboxEventsForOrder, retryErpQueue } from '../src/services/erp/erpMiddleware';
import { reserveStock } from '../src/services/inventory/reserveStock';
import { applyPickScan } from '../src/services/fulfillment/scan';
import {
  AllocatedSource,
  CartItem,
  CustomerProfile,
  ErpOutboxEvent,
  ErpSystem,
  OrderLineItem,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentTransaction,
  ProductBundle,
  SimpleSku,
  StoreOrder,
  WarehouseCode,
} from '../src/types/catalog';
import {
  createInitialBundles,
  createInitialErpOutbox,
  createInitialOrders,
  generate1000Skus,
  INITIAL_CUSTOMERS,
} from '../src/data/catalogSeeder';
import { checkGates, firstBlocking, GateContext, GatedAction } from './gates';
import type { JobResult } from './jobs';
import { readJsonSnapshot, writeJsonSnapshotAtomic } from './persistence';
import { dispatchErpEventHttp, ErpAdapterConfig } from './integrations/erpAdapter';
import { initiateMyFatoorahPayment, MyFatoorahConfig } from './integrations/myfatoorahAdapter';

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

export interface PersistedStoreState {
  skus: SimpleSku[];
  orders: StoreOrder[];
  outbox: ErpOutboxEvent[];
  bundles: ProductBundle[];
  customers: CustomerProfile[];
  payments: PaymentTransaction[];
  shortages: Shortage[];
  notifications: QueuedNotification[];
  erpSystem: ErpSystem;
  erpOffline: boolean;
  seq: number;
}

const PAYMENTS: PaymentMethod[] = ['مدى', 'Apple Pay', 'Tabby', 'Tamara', 'COD', 'رصيد آجل'];
const ERP_SYSTEMS: ErpSystem[] = ['Oracle Fusion', 'SAP S/4HANA', 'Odoo 17'];
const DEFAULT_NEW_CUSTOMER_CREDIT_LIMIT_SAR = 3000;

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
  bundles: ProductBundle[] = [];
  customers: CustomerProfile[] = [];
  payments: PaymentTransaction[] = [];
  shortages: Shortage[] = [];
  notifications: QueuedNotification[] = [];
  erpSystem: ErpSystem = 'Oracle Fusion';
  erpOffline = false;
  private seq = 0;
  private readonly persistFile?: string;
  private readonly persistHook?: (state: PersistedStoreState) => void;

  constructor(seed?: {
    skus: SimpleSku[];
    orders: StoreOrder[];
    outbox: ErpOutboxEvent[];
    bundles?: ProductBundle[];
    customers?: CustomerProfile[];
    payments?: PaymentTransaction[];
    persistFile?: string;
    /** Database mode: a state already loaded by the caller. Takes precedence over persistFile. */
    initialState?: PersistedStoreState;
    /** Database mode: receives the full state after each change, instead of writing persistFile. */
    persistHook?: (state: PersistedStoreState) => void;
  }) {
    this.persistFile = seed?.persistFile;
    this.persistHook = seed?.persistHook;
    const snap = seed?.initialState ?? (this.persistFile ? readJsonSnapshot<PersistedStoreState>(this.persistFile) : undefined);
    {
      if (snap) {
        this.skus = snap.skus;
        for (const o of snap.orders) this.orderMap.set(o.id, o);
        this.outboxList = [...snap.outbox];
        this.bundles = snap.bundles ?? createInitialBundles(this.skus);
        this.customers = snap.customers ?? INITIAL_CUSTOMERS.map((c) => ({ ...c }));
        this.payments = snap.payments ?? [];
        this.shortages = snap.shortages ?? [];
        this.notifications = snap.notifications ?? [];
        this.erpSystem = snap.erpSystem ?? 'Oracle Fusion';
        this.erpOffline = Boolean(snap.erpOffline);
        this.seq = snap.seq ?? 0;
        return;
      }
    }

    if (seed) {
      this.skus = seed.skus;
      for (const o of seed.orders) this.orderMap.set(o.id, o);
      this.outboxList = [...seed.outbox];
      this.bundles = seed.bundles ?? createInitialBundles(this.skus);
      this.customers = seed.customers ?? INITIAL_CUSTOMERS.map((c) => ({ ...c }));
      this.payments = seed.payments ?? [];
    } else {
      this.skus = generate1000Skus();
      const initial = createInitialOrders(this.skus);
      for (const o of initial) this.orderMap.set(o.id, o);
      this.outboxList = createInitialErpOutbox(initial);
      this.bundles = createInitialBundles(this.skus);
      this.customers = INITIAL_CUSTOMERS.map((c) => ({ ...c }));
      this.payments = [];
    }

    this.persist();
  }

  /** The full persisted state. Used by the file and database writers and by reports. */
  toPersistedState(): PersistedStoreState {
    return {
      skus: this.skus,
      orders: this.orders,
      outbox: this.outboxList,
      bundles: this.bundles,
      customers: this.customers,
      payments: this.payments,
      shortages: this.shortages,
      notifications: this.notifications,
      erpSystem: this.erpSystem,
      erpOffline: this.erpOffline,
      seq: this.seq,
    };
  }

  private persist(): void {
    if (!this.persistFile && !this.persistHook) return;
    const state = this.toPersistedState();
    if (this.persistHook) {
      this.persistHook(state);
      return;
    }
    writeJsonSnapshotAtomic(this.persistFile!, state);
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

  private findOrPreviewCustomer(name: string, phone: string, city: string, nowStr: string): {
    customer: CustomerProfile;
    isNew: boolean;
  } {
    const cleanPhone = phone.trim();
    const cleanName = name.trim();
    const existing = this.customers.find((c) => c.phone === cleanPhone || c.name === cleanName);
    if (existing) return { customer: existing, isNew: false };
    return {
      isNew: true,
      customer: {
        id: `CUST-${100 + this.customers.length + 1}`,
        name: cleanName,
        phone: cleanPhone,
        city: city.trim(),
        segment: 'عملاء جدد',
        totalSpentSar: 0,
        ordersCount: 0,
        creditLimitSar: DEFAULT_NEW_CUSTOMER_CREDIT_LIMIT_SAR,
        creditSpentSar: 0,
        lastOrderAt: nowStr,
      },
    };
  }

  placeOrder(input: OrderInput, now = new Date()): StoreResult<StoreOrder> {
    if (!input.customerName?.trim() || !input.phone?.trim() || !input.city?.trim()) {
      return { ok: false, code: 'invalid_customer', message: 'اسم العميل والجوال والمدينة مطلوبة.' };
    }
    if (!PAYMENTS.includes(input.paymentMethod)) {
      return { ok: false, code: 'invalid_payment', message: 'طريقة الدفع غير مدعومة.' };
    }
    if (!Array.isArray(input.cart) || input.cart.length === 0) {
      return { ok: false, code: 'empty_cart', message: 'سلة المشتريات فارغة.' };
    }

    // Expand bundle SKUs cleanly before reserving component stock so overselling cannot slip through.
    const expandedComponents: CartItem[] = [];
    const bundleAllocations: { bundle: ProductBundle; bundleQty: number }[] = [];
    const standaloneSkus: CartItem[] = [];

    for (const line of input.cart) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) {
        return { ok: false, code: 'invalid_qty', message: `كمية غير صالحة للصنف ${line.sku}.` };
      }
      const bundle = this.bundles.find((b) => b.bundleSku === line.sku && b.active);
      if (bundle) {
        bundleAllocations.push({ bundle, bundleQty: line.qty });
        for (const comp of bundle.components) {
          expandedComponents.push({ sku: comp.sku, qty: comp.qty * line.qty });
        }
      } else {
        standaloneSkus.push(line);
        expandedComponents.push(line);
      }
    }

    // Validate pricing and credit limits before mutating SKU stock.
    const standaloneTotal = standaloneSkus.reduce((sum, l) => {
      const s = this.skus.find((x) => x.sku === l.sku);
      return sum + (s ? s.priceSar * l.qty : 0);
    }, 0);
    const bundlesTotal = bundleAllocations.reduce((sum, b) => sum + b.bundle.bundlePriceSar * b.bundleQty, 0);
    const previewTotalSar = standaloneTotal + bundlesTotal;

    const nowStr = now.toISOString().slice(0, 16).replace('T', ' ');
    const { customer, isNew } = this.findOrPreviewCustomer(input.customerName, input.phone, input.city, nowStr);

    if (input.paymentMethod === 'رصيد آجل') {
      const availableCredit = Math.max(0, customer.creditLimitSar - customer.creditSpentSar);
      if (previewTotalSar > availableCredit) {
        return {
          ok: false,
          code: 'credit_limit_exceeded',
          message: `تجاوز الحد الائتماني: المطلوب ${previewTotalSar} ر.س يتجاوز الرصيد المتاح للعميل (${availableCredit} ر.س).`,
        };
      }
    }

    const reserved = reserveStock(this.skus, expandedComponents, preferredWarehouse(input.city));
    if (!reserved.ok) return { ok: false, code: 'oversell', message: reserved.message };

    // Build order lines preserving exact warehouse allocations per line.
    const remainingReserved = new Map<string, { warehouse: WarehouseCode; qty: number }[]>(
      reserved.lines.map((l) => [l.sku, l.allocations.map((a) => ({ ...a }))])
    );

    const consumeAllocations = (sku: string, needed: number): AllocatedSource[] => {
      const pool = remainingReserved.get(sku) ?? [];
      const taken: AllocatedSource[] = [];
      let rem = needed;
      for (const entry of pool) {
        if (rem <= 0) break;
        if (entry.qty <= 0) continue;
        const take = Math.min(entry.qty, rem);
        entry.qty -= take;
        rem -= take;
        taken.push({ warehouse: entry.warehouse, qty: take, pickedQty: 0 });
      }
      return taken;
    };

    const items: OrderLineItem[] = [];

    const mergedStandaloneMap = new Map<string, number>();
    for (const st of standaloneSkus) {
      mergedStandaloneMap.set(st.sku, (mergedStandaloneMap.get(st.sku) ?? 0) + st.qty);
    }

    for (const [sku, qty] of mergedStandaloneMap) {
      const src = this.skus.find((s) => s.sku === sku)!;
      const allocs = consumeAllocations(sku, qty);
      items.push({
        sku: src.sku,
        barcode: src.barcode,
        modelName: src.modelName,
        colorName: src.colorName,
        size: src.size,
        qty,
        pickedQty: 0,
        unitPriceSar: src.priceSar,
        warehouse: allocs[0]?.warehouse ?? preferredWarehouse(input.city),
        allocations: allocs,
      });
    }

    for (const { bundle, bundleQty } of bundleAllocations) {
      const compDetails = bundle.components.map((c) => ({
        comp: c,
        src: this.skus.find((s) => s.sku === c.sku)!,
      }));
      const listSumPerBundle = Math.max(
        1,
        compDetails.reduce((s, d) => s + d.src.priceSar * d.comp.qty, 0)
      );
      let assignedBundleSar = 0;
      compDetails.forEach((d, idx) => {
        const lineQty = d.comp.qty * bundleQty;
        const isLast = idx === compDetails.length - 1;
        const targetUnitPrice = isLast
          ? Math.max(1, Math.round(((bundle.bundlePriceSar * bundleQty - assignedBundleSar) / lineQty) * 100) / 100)
          : Math.max(1, Math.round(((bundle.bundlePriceSar * (d.src.priceSar / listSumPerBundle)) * 100)) / 100);
        assignedBundleSar += targetUnitPrice * lineQty;
        const allocs = consumeAllocations(d.src.sku, lineQty);
        items.push({
          sku: d.src.sku,
          barcode: d.src.barcode,
          modelName: `${d.src.modelName} (${bundle.nameAr})`,
          colorName: d.src.colorName,
          size: d.src.size,
          qty: lineQty,
          pickedQty: 0,
          unitPriceSar: targetUnitPrice,
          warehouse: allocs[0]?.warehouse ?? preferredWarehouse(input.city),
          allocations: allocs,
          bundleId: bundle.id,
        });
      });
    }

    let number = 100500 + (this.orderMap.size * 7 + this.seq) % 899400;
    while (this.orderMap.has(`MAG-${number}`)) number += 1;
    const orderId = `MAG-${number}`;
    const totalSar = Math.round(items.reduce((sum, l) => sum + l.qty * l.unitPriceSar, 0) * 100) / 100;
    const isCredit = input.paymentMethod === 'رصيد آجل';

    const order: StoreOrder = {
      id: orderId,
      customerId: customer.id,
      customerName: customer.name,
      phone: customer.phone,
      city: input.city.trim(),
      status: 'Pending',
      paymentMethod: input.paymentMethod,
      paymentStatus: isCredit ? 'Paid' : 'Pending',
      ...(isCredit ? { creditChargedSar: totalSar } : {}),
      totalSar,
      carrier: input.city.includes('جدة') ? 'Aramex' : 'SMSA',
      awbNumber: `AWB-${number * 13}`,
      invoiceNumber: `INV-2026-${orderId.slice(-3)}`,
      createdAt: nowStr,
      items,
    };

    const nextOrdersCount = customer.ordersCount + 1;
    const updatedCustomer: CustomerProfile = {
      ...customer,
      ordersCount: nextOrdersCount,
      totalSpentSar: Math.round((customer.totalSpentSar + totalSar) * 100) / 100,
      creditSpentSar: isCredit
        ? Math.round((customer.creditSpentSar + totalSar) * 100) / 100
        : customer.creditSpentSar,
      segment: nextOrdersCount >= 5 ? 'VIP' : nextOrdersCount >= 2 ? 'متكررو الشراء' : 'عملاء جدد',
      lastOrderAt: nowStr,
    };
    if (isNew) {
      this.customers.unshift(updatedCustomer);
    } else {
      this.customers = this.customers.map((c) => (c.id === customer.id ? updatedCustomer : c));
    }

    if (isCredit) {
      const txNow = now.toISOString();
      this.payments.unshift({
        id: this.nextId('PAY'),
        orderId,
        gateway: 'InternalCredit',
        mode: 'sandbox_gateway',
        invoiceId: `CRD-${orderId}`,
        amountSar: totalSar,
        status: 'Paid',
        idempotencyKey: `credit_${orderId}`,
        createdAt: txNow,
        updatedAt: txNow,
      });
    }

    this.skus = reserved.skus;
    this.orderMap.set(order.id, order);
    for (const event of buildOutboxEventsForOrder(order, this.erpSystem, this.erpOffline)) this.outboxList.push(event);
    this.persist();
    return { ok: true, value: order };
  }

  scan(orderId: string, barcode: string): StoreResult<{ message: string; order: StoreOrder }> {
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    const res = applyPickScan(order, barcode);
    if (!res.ok) return { ok: false, code: 'scan_rejected', message: res.message };
    this.orderMap.set(orderId, res.order);
    this.persist();
    return { ok: true, value: { message: res.message, order: res.order } };
  }

  /**
   * Partial shipment: reduces the ordered quantity of one line by the missing amount,
   * recomputes the order total, restores excess credit if paid on credit, and queues notices.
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
    const items = order.items.map((it) => {
      if (it.sku !== sku) return it;
      let toTrim = missingQty;
      const allocations = it.allocations?.map((a) => {
        if (toTrim <= 0) return a;
        const removable = Math.max(0, a.qty - a.pickedQty);
        const drop = Math.min(removable, toTrim);
        toTrim -= drop;
        return { ...a, qty: a.qty - drop };
      }).filter((a) => a.qty > 0);
      return { ...it, qty: it.qty - missingQty, ...(allocations ? { allocations } : {}) };
    });

    const oldTotal = order.totalSar;
    const newTotal = Math.round(items.reduce((s, l) => s + l.qty * l.unitPriceSar, 0) * 100) / 100;
    const reduction = Math.max(0, Math.round((oldTotal - newTotal) * 100) / 100);

    let nextCreditCharged = order.creditChargedSar ?? 0;
    if (reduction > 0) {
      const creditRefund = Math.min(nextCreditCharged, reduction);
      nextCreditCharged = Math.max(0, Math.round((nextCreditCharged - creditRefund) * 100) / 100);
      this.customers = this.customers.map((c) =>
        c.id === order.customerId
          ? {
              ...c,
              totalSpentSar: Math.max(0, Math.round((c.totalSpentSar - reduction) * 100) / 100),
              creditSpentSar: Math.max(0, Math.round((c.creditSpentSar - creditRefund) * 100) / 100),
            }
          : c
      );
    }

    this.orderMap.set(orderId, {
      ...order,
      items,
      totalSar: newTotal,
      ...(order.creditChargedSar !== undefined ? { creditChargedSar: nextCreditCharged } : {}),
    });
    this.shortages.push(shortage);
    const createdAt = now.toISOString();
    this.notifications.push(
      { id: this.nextId('NTF'), to: 'returns_specialist', orderId, shortageId: shortage.id, status: 'queued', createdAt },
      { id: this.nextId('NTF'), to: 'customer', orderId, shortageId: shortage.id, status: 'queued', createdAt }
    );
    this.persist();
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
    this.persist();
    return { ok: true, value: updated };
  }

  /** Cancels an order, restores unpicked units to exact allocated warehouses, and refunds credit spent. */
  cancel(orderId: string, reason: string, actor: string, ctx: GateContext, now = new Date()): StoreResult<StoreOrder> {
    if (!reason?.trim()) return { ok: false, code: 'reason_required', message: 'سبب الإلغاء مطلوب.' };
    const g = this.gated(orderId, 'cancel', ctx);
    if (!g.ok) return g;
    const order = g.value;
    let skus = this.skus;

    for (const it of order.items) {
      const sources: AllocatedSource[] =
        it.allocations && it.allocations.length > 0
          ? it.allocations
          : [{ warehouse: it.warehouse, qty: it.qty, pickedQty: it.pickedQty }];
      for (const src of sources) {
        const back = src.qty - src.pickedQty;
        if (back <= 0) continue;
        skus = skus.map((s) =>
          s.sku === it.sku ? { ...s, stock: { ...s.stock, [src.warehouse]: s.stock[src.warehouse] + back } } : s
        );
      }
    }
    this.skus = skus;

    const creditRefund = order.creditChargedSar ?? 0;
    this.customers = this.customers.map((c) =>
      c.id === order.customerId
        ? {
            ...c,
            totalSpentSar: Math.max(0, Math.round((c.totalSpentSar - order.totalSar) * 100) / 100),
            creditSpentSar: Math.max(0, Math.round((c.creditSpentSar - creditRefund) * 100) / 100),
          }
        : c
    );

    const updated: StoreOrder = {
      ...order,
      status: 'Cancelled',
      paymentStatus: creditRefund > 0 || order.paymentStatus === 'Paid' ? 'Refunded' : order.paymentStatus,
      creditChargedSar: 0,
      cancelled: { reason: reason.trim(), by: actor, at: now.toISOString() },
    };
    this.orderMap.set(orderId, updated);
    this.persist();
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
    this.persist();
    return { orderId, status: 'ok', message: shippingStatus };
  }

  /** One order of a label job. Reprinting is allowed; the flag records that a label was produced. */
  printLabelOne(orderId: string, ctx: GateContext): JobResult {
    const g = this.gated(orderId, 'print_label', ctx);
    if (!g.ok) return { orderId, status: 'failed', code: g.code, message: g.message };
    this.orderMap.set(orderId, { ...g.value, labelPrinted: true });
    this.persist();
    return { orderId, status: 'ok', message: 'LBL-' + g.value.awbNumber };
  }

  setErpConfig(input: { erpSystem?: ErpSystem; erpOffline?: boolean }): StoreResult<{ erpSystem: ErpSystem; erpOffline: boolean }> {
    if (input.erpSystem !== undefined) {
      if (!ERP_SYSTEMS.includes(input.erpSystem)) {
        return { ok: false, code: 'invalid_erp', message: 'نظام الـ ERP غير مدعوم.' };
      }
      this.erpSystem = input.erpSystem;
    }
    if (input.erpOffline !== undefined) {
      this.erpOffline = Boolean(input.erpOffline);
    }
    this.persist();
    return { ok: true, value: { erpSystem: this.erpSystem, erpOffline: this.erpOffline } };
  }

  /** Synchronous local retry helper (kept compatible for unit tests). */
  retryErp(): { recoveredCount: number; stillFailed: number } {
    const { updated, recoveredCount } = retryErpQueue(this.outboxList, this.erpOffline);
    this.outboxList = updated;
    this.persist();
    return { recoveredCount, stillFailed: updated.filter((e) => e.status !== 'Synced').length };
  }

  /** Retries failed/pending ERP outbox events over live HTTP when configured, or local simulation otherwise. */
  async retryErpAsync(
    adapterConfig?: ErpAdapterConfig
  ): Promise<{ recoveredCount: number; stillFailed: number; mode: 'live_http' | 'local_simulation' }> {
    if (!adapterConfig?.webhookUrl || this.erpOffline) {
      return { ...this.retryErp(), mode: adapterConfig?.webhookUrl ? 'live_http' : 'local_simulation' };
    }

    let recoveredCount = 0;
    const nextList: ErpOutboxEvent[] = [];
    for (const ev of this.outboxList) {
      if (ev.status === 'Synced') {
        nextList.push(ev);
        continue;
      }
      const res = await dispatchErpEventHttp(ev, adapterConfig);
      if (res.delivered) {
        recoveredCount += 1;
        nextList.push({ ...ev, status: 'Synced', attempts: ev.attempts + 1, lastError: undefined });
      } else {
        nextList.push({ ...ev, status: 'Failed', attempts: ev.attempts + 1, lastError: res.error });
      }
    }
    this.outboxList = nextList;
    this.persist();
    return {
      recoveredCount,
      stillFailed: nextList.filter((e) => e.status !== 'Synced').length,
      mode: 'live_http',
    };
  }

  async initiateOrderPayment(
    orderId: string,
    idempotencyKey: string,
    config?: MyFatoorahConfig
  ): Promise<StoreResult<PaymentTransaction>> {
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    if (order.status === 'Cancelled') {
      return { ok: false, code: 'already_cancelled', message: 'لا يمكن تحصيل دفعة لطلب ملغى.' };
    }
    if (order.paymentStatus === 'Paid') {
      const existingPaid = this.payments.find((p) => p.orderId === orderId && p.status === 'Paid');
      if (existingPaid) return { ok: true, value: existingPaid };
    }

    const existingIdem = this.payments.find((p) => p.idempotencyKey === idempotencyKey && p.orderId === orderId);
    if (existingIdem) return { ok: true, value: existingIdem };

    const res = await initiateMyFatoorahPayment(
      {
        orderId: order.id,
        amountSar: order.totalSar,
        customerName: order.customerName,
        phone: order.phone,
        idempotencyKey,
      },
      config
    );
    if (!res.ok || !res.invoiceId) {
      return { ok: false, code: 'payment_gateway_error', message: res.error ?? 'تعذر تهيئة الدفع.' };
    }

    const nowIso = new Date().toISOString();
    const tx: PaymentTransaction = {
      id: this.nextId('PAY'),
      orderId: order.id,
      gateway: 'MyFatoorah',
      mode: res.mode,
      invoiceId: res.invoiceId,
      paymentUrl: res.paymentUrl,
      amountSar: order.totalSar,
      status: 'Pending',
      idempotencyKey,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.payments.unshift(tx);
    this.orderMap.set(order.id, { ...order, paymentRef: tx.invoiceId, paymentStatus: 'Pending' });
    this.persist();
    return { ok: true, value: tx };
  }

  applyPaymentWebhook(input: {
    invoiceId?: string;
    orderId?: string;
    paymentStatus: OrderPaymentStatus;
  }): StoreResult<{ order: StoreOrder; payment?: PaymentTransaction }> {
    const allowed: readonly OrderPaymentStatus[] = ['Pending', 'Paid', 'Failed', 'Refunded'];
    if (!allowed.includes(input.paymentStatus)) {
      return { ok: false, code: 'invalid_payment_status', message: 'حالة الدفع غير صالحة.' };
    }
    const tx =
      (input.invoiceId ? this.payments.find((p) => p.invoiceId === input.invoiceId) : undefined) ??
      (input.orderId ? this.payments.find((p) => p.orderId === input.orderId) : undefined);

    const targetOrderId = input.orderId || tx?.orderId;
    if (!targetOrderId) return { ok: false, code: 'not_found', message: 'معرف الطلب أو الفاتورة غير موجود.' };
    const order = this.orderMap.get(targetOrderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };

    const nowIso = new Date().toISOString();
    let updatedTx: PaymentTransaction | undefined;
    if (tx) {
      updatedTx = { ...tx, status: input.paymentStatus, updatedAt: nowIso };
      this.payments = this.payments.map((p) => (p.id === tx.id ? updatedTx! : p));
    } else if (input.invoiceId) {
      updatedTx = {
        id: this.nextId('PAY'),
        orderId: order.id,
        gateway: 'MyFatoorah',
        mode: 'sandbox_gateway',
        invoiceId: input.invoiceId,
        amountSar: order.totalSar,
        status: input.paymentStatus,
        idempotencyKey: `wh_${input.invoiceId}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.payments.unshift(updatedTx);
    }

    const updatedOrder: StoreOrder = {
      ...order,
      paymentStatus: input.paymentStatus,
      ...(updatedTx ? { paymentRef: updatedTx.invoiceId } : {}),
    };
    this.orderMap.set(order.id, updatedOrder);
    this.persist();
    return { ok: true, value: { order: updatedOrder, payment: updatedTx } };
  }

  /** Updates order status manually (cancellations must go through cancel() to capture reason and restock). */
  updateOrderStatus(
    orderId: string,
    status: OrderStatus
  ): StoreResult<{ order: StoreOrder; previousStatus: OrderStatus }> {
    const ALLOWED: readonly OrderStatus[] = ['Pending', 'Processing', 'Shipped', 'Completed', 'Returned'];
    if (status === 'Cancelled') {
      return {
        ok: false,
        code: 'use_cancel_endpoint',
        message: 'لإلغاء الطلب استخدم إجراء الإلغاء مع تحديد السبب لإعادة المخزون.',
      };
    }
    if (!ALLOWED.includes(status)) {
      return { ok: false, code: 'invalid_status', message: 'حالة الطلب غير صالحة.' };
    }
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    if (order.status === 'Cancelled') {
      return { ok: false, code: 'already_cancelled', message: 'لا يمكن تغيير حالة طلب ملغى.' };
    }
    if (order.onHold && (status === 'Shipped' || status === 'Completed')) {
      return { ok: false, code: 'on_hold', message: 'الطلب معلّق، ويجب رفع التعليق قبل شحنه أو إكماله.' };
    }
    const previousStatus = order.status;
    const updated: StoreOrder = { ...order, status };
    this.orderMap.set(orderId, updated);
    this.persist();
    return { ok: true, value: { order: updated, previousStatus } };
  }

  /** Completes order packing once all ordered quantities have been scanned by barcode. */
  completePacking(orderId: string): StoreResult<StoreOrder> {
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    if (order.status === 'Cancelled' || order.status === 'Returned') {
      return { ok: false, code: 'invalid_state', message: 'لا يمكن اعتماد التغليف لهذا الطلب في حالته الحالية.' };
    }
    if (order.status === 'Shipped' || order.status === 'Completed') {
      return { ok: false, code: 'already_shipped', message: 'الطلب مشحون أو مكتمل مسبقاً.' };
    }
    if (order.onHold) {
      return { ok: false, code: 'on_hold', message: 'الطلب معلّق، ويجب رفع التعليق قبل اعتماد التغليف.' };
    }
    if (!order.items.every((it) => it.pickedQty >= it.qty)) {
      return {
        ok: false,
        code: 'incomplete_pick',
        message: 'لا يمكن اعتماد التغليف قبل اكتمال مسح جميع الأصناف بالباركود.',
      };
    }
    const updated: StoreOrder = {
      ...order,
      status: 'Shipped',
      shippingCarrier: order.shippingCarrier ?? order.carrier,
      shippingStatus: order.shippingStatus ?? `${order.carrier} - Ready For Delivery`,
    };
    this.orderMap.set(orderId, updated);
    this.persist();
    return { ok: true, value: updated };
  }

  /** Reassigns pre-shipment fulfillment warehouse and atomically moves all allocated stock if available. */
  reassignWarehouse(
    orderId: string,
    warehouse: WarehouseCode
  ): StoreResult<{ order: StoreOrder; warehouse: WarehouseCode }> {
    const WAREHOUSES: readonly WarehouseCode[] = ['RUH', 'JED', 'DMM'];
    if (!WAREHOUSES.includes(warehouse)) {
      return { ok: false, code: 'invalid_warehouse', message: 'رمز المستودع غير صالح.' };
    }
    const order = this.orderMap.get(orderId);
    if (!order) return { ok: false, code: 'not_found', message: 'الطلب غير موجود.' };
    if (order.status !== 'Pending' && order.status !== 'Processing') {
      return { ok: false, code: 'invalid_state', message: 'لا يمكن تغيير المستودع بعد شحن الطلب أو إغلاقه.' };
    }
    if (order.items.some((it) => it.pickedQty > 0)) {
      return {
        ok: false,
        code: 'already_picked',
        message: 'لا يمكن إعادة توجيه المستودع بعد بدء مسح الباركود في المستودع الحالي.',
      };
    }

    const nextSkus = this.skus.map((s) => ({ ...s, stock: { ...s.stock } }));
    const skuMap = new Map(nextSkus.map((s) => [s.sku, s]));
    for (const it of order.items) {
      const skuObj = skuMap.get(it.sku);
      if (!skuObj) {
        return { ok: false, code: 'not_found', message: `الصنف ${it.sku} غير موجود.` };
      }
      const sources: AllocatedSource[] =
        it.allocations && it.allocations.length > 0
          ? it.allocations
          : [{ warehouse: it.warehouse, qty: it.qty, pickedQty: 0 }];
      const neededFromTarget = sources
        .filter((a) => a.warehouse !== warehouse)
        .reduce((sum, a) => sum + a.qty, 0);
      if (skuObj.stock[warehouse] < neededFromTarget) {
        return {
          ok: false,
          code: 'insufficient_warehouse_stock',
          message: `مخزون مستودع ${warehouse} غير كافٍ للصنف ${it.sku} (المطلوب ${neededFromTarget}، المتاح ${skuObj.stock[warehouse]}).`,
        };
      }
      for (const a of sources) {
        if (a.warehouse === warehouse) continue;
        skuObj.stock[warehouse] -= a.qty;
        skuObj.stock[a.warehouse] += a.qty;
      }
    }

    this.skus = nextSkus;
    const updated: StoreOrder = {
      ...order,
      items: order.items.map((it) => ({
        ...it,
        warehouse,
        allocations: [{ warehouse, qty: it.qty, pickedQty: 0 }],
      })),
    };
    this.orderMap.set(orderId, updated);
    this.persist();
    return { ok: true, value: { order: updated, warehouse } };
  }

  /** Bulk updates price and/or warehouse stock for selected SKUs without allowing negative stock. */
  bulkUpdateSkus(input: {
    skuIds: string[];
    newPriceSar?: number;
    addStock?: number;
    warehouse?: WarehouseCode;
  }): StoreResult<{ updatedCount: number }> {
    const WAREHOUSES: readonly WarehouseCode[] = ['RUH', 'JED', 'DMM'];
    if (!Array.isArray(input.skuIds) || input.skuIds.length === 0 || input.skuIds.length > 1000) {
      return { ok: false, code: 'invalid_body', message: 'يجب تحديد صنف واحد على الأقل للتعديل.' };
    }
    const hasPrice = input.newPriceSar !== undefined;
    const hasStock = input.addStock !== undefined;
    if (!hasPrice && !hasStock) {
      return { ok: false, code: 'invalid_body', message: 'حدد سعراً جديداً أو كمية لتعديل المخزون.' };
    }
    if (
      hasPrice &&
      (typeof input.newPriceSar !== 'number' || !Number.isFinite(input.newPriceSar) || input.newPriceSar <= 0 || input.newPriceSar > 100000)
    ) {
      return { ok: false, code: 'invalid_price', message: 'السعر الجديد يجب أن يكون عدداً موجباً صالحاً.' };
    }
    if (
      hasStock &&
      (typeof input.addStock !== 'number' ||
        !Number.isInteger(input.addStock) ||
        Math.abs(input.addStock) > 10000 ||
        !input.warehouse ||
        !WAREHOUSES.includes(input.warehouse))
    ) {
      return { ok: false, code: 'invalid_stock_patch', message: 'كمية المخزون أو رمز المستودع غير صالح.' };
    }

    const idSet = new Set(input.skuIds);
    let updatedCount = 0;
    const nextSkus = this.skus.map((item) => {
      if (!idSet.has(item.sku)) return item;
      updatedCount += 1;
      const nextPrice = hasPrice ? Math.round(input.newPriceSar! * 100) / 100 : item.priceSar;
      const nextStock = { ...item.stock };
      if (hasStock && input.warehouse) {
        nextStock[input.warehouse] = Math.max(0, nextStock[input.warehouse] + input.addStock!);
      }
      return { ...item, priceSar: nextPrice, stock: nextStock };
    });

    if (updatedCount === 0) {
      return { ok: false, code: 'not_found', message: 'لم يُعثر على أي صنف مطابق.' };
    }
    this.skus = nextSkus;
    this.persist();
    return { ok: true, value: { updatedCount } };
  }

  /** One page of orders, newest first. Page size is capped by the caller. */
  ordersPage(offset: number, limit: number): { total: number; orders: StoreOrder[] } {
    const newestFirst = this.orders.reverse();
    return { total: newestFirst.length, orders: newestFirst.slice(offset, offset + limit) };
  }

  snapshot() {
    return {
      skus: this.skus,
      // Newest first for the UI.
      orders: this.orders.reverse(),
      outbox: [...this.outboxList].reverse(),
      bundles: this.bundles,
      customers: this.customers,
      payments: this.payments,
      erpSystem: this.erpSystem,
      erpOffline: this.erpOffline,
      shortages: this.shortages,
      notifications: this.notifications,
    };
  }
}
