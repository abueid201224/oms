import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StoreOrder } from '../../types/catalog';
import { applyPickScan } from './scan';

const order = (): StoreOrder =>
  ({
    id: 'MAG-1',
    status: 'Pending',
    items: [{ sku: 'A', barcode: '111', qty: 1, pickedQty: 0 }],
  }) as unknown as StoreOrder;

test('a line can be picked once; a duplicate scan is refused', () => {
  const first = applyPickScan(order(), '111');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.order.items[0].pickedQty, 1);
  assert.equal(first.order.status, 'Processing');

  const dup = applyPickScan(first.order, '111');
  assert.equal(dup.ok, false);
});

test('a barcode that is not on the order is refused and the input is untouched', () => {
  const o = order();
  const res = applyPickScan(o, '999');
  assert.equal(res.ok, false);
  assert.equal(o.items[0].pickedQty, 0);
});
