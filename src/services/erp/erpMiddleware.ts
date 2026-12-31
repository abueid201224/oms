import { ErpOutboxEvent, ErpSystem, StoreOrder } from '../../types/catalog';

export function buildOutboxEventsForOrder(
  order: StoreOrder,
  erpSystem: ErpSystem,
  erpOffline: boolean
): ErpOutboxEvent[] {
  return order.items.map((item, idx) => {
    const idempotencyKey = `idem_${order.id}_${item.sku}`;
    const dispensingOrderId = `${
      erpSystem === 'Oracle Fusion' ? 'ORA-DSP' : erpSystem === 'SAP S/4HANA' ? 'SAP-OBD' : 'ODO-PCK'
    }-${Math.floor(10000 + Math.random() * 89999)}`;

    return {
      id: `OUT-${Date.now().toString().slice(-5)}-${idx + 1}`,
      orderId: order.id,
      sku: item.sku,
      qty: item.qty,
      erpSystem,
      dispensingOrderId,
      idempotencyKey,
      status: erpOffline ? 'Failed' : 'Synced',
      attempts: 1,
      createdAt: order.createdAt,
      lastError: erpOffline ? 'HTTP 503: تعذر الوصول لخادم الـ ERP (تم الحفظ في Outbox / DLQ)' : undefined,
    };
  });
}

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
