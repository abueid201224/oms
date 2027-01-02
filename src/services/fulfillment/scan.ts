import { StoreOrder } from '../../types/catalog';

export type ScanResult =
  | { ok: true; message: string; order: StoreOrder }
  | { ok: false; message: string };

/**
 * Applies one barcode scan to an order line. Pure: returns a new order on success.
 * A line cannot be picked beyond its ordered quantity (duplicate-scan guard).
 */
export function applyPickScan(order: StoreOrder, barcode: string): ScanResult {
  const line =
    order.items.find((it) => it.barcode === barcode && it.pickedQty < it.qty) ??
    order.items.find((it) => it.barcode === barcode);
  if (!line) {
    return { ok: false, message: `الباركود ${barcode} لا يطابق أي صنف في الطلب ${order.id}.` };
  }
  if (line.pickedQty >= line.qty) {
    return {
      ok: false,
      message: `رفض المسح المكرر: الصنف (${line.sku}) مكتمل المسح مسبقاً (${line.pickedQty}/${line.qty}).`,
    };
  }
  return {
    ok: true,
    message: `تم تأكيد مسح ${line.sku} (${line.pickedQty + 1}/${line.qty}).`,
    order: {
      ...order,
      status: order.status === 'Pending' ? 'Processing' : order.status,
      items: order.items.map((it) => {
        if (it.barcode !== barcode) return it;
        let bumped = false;
        const allocations = it.allocations?.map((a) => {
          if (!bumped && a.pickedQty < a.qty) {
            bumped = true;
            return { ...a, pickedQty: a.pickedQty + 1 };
          }
          return a;
        });
        return {
          ...it,
          pickedQty: it.pickedQty + 1,
          ...(allocations ? { allocations } : {}),
        };
      }),
    },
  };
}
