import { CartItem, SimpleSku, WarehouseCode } from '../../types/catalog';

export const WAREHOUSES: WarehouseCode[] = ['RUH', 'JED', 'DMM'];

export interface WarehouseAllocation {
  warehouse: WarehouseCode;
  qty: number;
}

export interface ReservedLine {
  sku: string;
  qty: number;
  warehouse: WarehouseCode;
  allocations: WarehouseAllocation[];
}

export type ReserveResult =
  | { ok: true; skus: SimpleSku[]; lines: ReservedLine[] }
  | { ok: false; message: string };

/**
 * Reserves stock for a cart without mutating the input.
 * - Quantities are aggregated per SKU first, so two cart lines for the same SKU cannot together exceed stock.
 * - Stock is taken from the preferred warehouse first, then from the others.
 * - Exact per-warehouse allocations are preserved so multi-warehouse splits restock to the exact source warehouse.
 */
export function reserveStock(
  skus: SimpleSku[],
  cart: CartItem[],
  preferredWarehouse: WarehouseCode
): ReserveResult {
  const requested = new Map<string, number>();
  for (const line of cart) {
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      return { ok: false, message: `كمية غير صالحة للصنف ${line.sku}.` };
    }
    requested.set(line.sku, (requested.get(line.sku) ?? 0) + line.qty);
  }

  for (const [sku, qty] of requested) {
    const item = skus.find((s) => s.sku === sku);
    if (!item) return { ok: false, message: `الصنف ${sku} غير موجود.` };
    const available = WAREHOUSES.reduce((sum, wh) => sum + item.stock[wh], 0);
    if (available < qty) {
      return {
        ok: false,
        message: `تم منع البيع الزائد (Overselling): الكمية المطلوبة من ${sku} (${qty}) تتجاوز المتاح (${available}).`,
      };
    }
  }

  const order: WarehouseCode[] = [preferredWarehouse, ...WAREHOUSES.filter((w) => w !== preferredWarehouse)];
  const nextSkus = skus.map((s) => (requested.has(s.sku) ? { ...s, stock: { ...s.stock } } : s));
  const lines: ReservedLine[] = [];

  for (const [sku, qty] of requested) {
    const target = nextSkus.find((s) => s.sku === sku)!;
    let remaining = qty;
    const allocations: WarehouseAllocation[] = [];
    for (const wh of order) {
      if (remaining <= 0) break;
      if (target.stock[wh] > 0) {
        const take = Math.min(target.stock[wh], remaining);
        target.stock[wh] -= take;
        remaining -= take;
        allocations.push({ warehouse: wh, qty: take });
      }
    }
    lines.push({ sku, qty, warehouse: allocations[0]?.warehouse ?? order[0], allocations });
  }

  return { ok: true, skus: nextSkus, lines };
}
