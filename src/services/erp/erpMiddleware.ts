import { ErpOutboxEvent, ErpSystem, StoreOrder } from '../../types/catalog';

/** Deterministic 32-bit FNV-1a hash, so the same (order, sku) always yields the same ERP reference. */
export function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

const ERP_PREFIX: Record<ErpSystem, string> = {
  'Oracle Fusion': 'ORA-DSP',
  'SAP S/4HANA': 'SAP-OBD',
  'Odoo 17': 'ODO-PCK',
};

/**
 * Builds one outbox event per order line.
 * - id is derived from order id + line index, so it is unique per line even when two orders are created in the same millisecond.
 * - dispensingOrderId and idempotencyKey are derived only from (order id, sku), so replaying the same order never creates a second ERP document.
 */
export function buildOutboxEventsForOrder(
  order: StoreOrder,
  erpSystem: ErpSystem,
  erpOffline: boolean
): ErpOutboxEvent[] {
  return order.items.map((item, idx) => {
    const key = `${order.id}|${item.sku}`;
    return {
      id: `OUT-${order.id}-${idx + 1}`,
      orderId: order.id,
      sku: item.sku,
      qty: item.qty,
      erpSystem,
      dispensingOrderId: `${ERP_PREFIX[erpSystem]}-${stableHash(key).toString(36).toUpperCase().padStart(6, '0').slice(-6)}`,
      idempotencyKey: `idem_${key}`,
      status: erpOffline ? 'Failed' : 'Synced',
      attempts: 1,
      createdAt: order.createdAt,
      lastError: erpOffline ? 'HTTP 503: تعذر الوصول لخادم الـ ERP (تم الحفظ في Outbox / DLQ)' : undefined,
    };
  });
}

/**
 * Retries every Failed/Pending event. Pure: returns a new array and never drops events.
 * Note: this is a local simulation of delivery; a real worker must call the ERP endpoint with the idempotency key.
 */
export function retryErpQueue(events: ErpOutboxEvent[], erpOffline: boolean): {
  updated: ErpOutboxEvent[];
  recoveredCount: number;
} {
  if (erpOffline) {
    return {
      updated: events.map((ev) =>
        ev.status !== 'Synced'
          ? {
              ...ev,
              attempts: ev.attempts + 1,
              lastError: 'فشلت إعادة المحاولة: خادم الـ ERP لا يزال في حالة انقطاع محاكى.',
            }
          : ev
      ),
      recoveredCount: 0,
    };
  }

  let recoveredCount = 0;
  const updated = events.map((ev) => {
    if (ev.status === 'Failed' || ev.status === 'Pending') {
      recoveredCount += 1;
      return {
        ...ev,
        status: 'Synced' as const,
        attempts: ev.attempts + 1,
        lastError: undefined,
      };
    }
    return ev;
  });

  return { updated, recoveredCount };
}
