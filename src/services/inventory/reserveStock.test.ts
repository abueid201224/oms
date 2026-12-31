import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimpleSku } from '../../types/catalog';
import { reserveStock } from './reserveStock';

const sku = (id: string, stock: { RUH: number; JED: number; DMM: number }): SimpleSku =>
  ({ sku: id, stock, priceSar: 100 }) as unknown as SimpleSku;

test('two cart lines for the same SKU cannot together exceed stock', () => {
  const skus = [sku('A', { RUH: 1, JED: 0, DMM: 0 })];
  const res = reserveStock(skus, [{ sku: 'A', qty: 1 }, { sku: 'A', qty: 1 }], 'RUH');
  assert.equal(res.ok, false);
});

test('a second order for the last unit is rejected and stock never goes negative', () => {
  let skus = [sku('A', { RUH: 1, JED: 0, DMM: 0 })];
  const first = reserveStock(skus, [{ sku: 'A', qty: 1 }], 'RUH');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  skus = first.skus;
  assert.equal(skus[0].stock.RUH, 0);

  const second = reserveStock(skus, [{ sku: 'A', qty: 1 }], 'RUH');
  assert.equal(second.ok, false);
  assert.equal(skus[0].stock.RUH, 0);
});

test('stock is taken from the preferred warehouse first, then spills over', () => {
  const skus = [sku('A', { RUH: 0, JED: 2, DMM: 3 })];
  const res = reserveStock(skus, [{ sku: 'A', qty: 4 }], 'JED');
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.lines[0].warehouse, 'JED');
  assert.deepEqual(res.skus[0].stock, { RUH: 0, JED: 0, DMM: 1 });
});

test('input stock is not mutated and unknown SKUs are refused', () => {
  const skus = [sku('A', { RUH: 2, JED: 0, DMM: 0 })];
  const res = reserveStock(skus, [{ sku: 'A', qty: 1 }], 'RUH');
  assert.equal(res.ok, true);
  assert.equal(skus[0].stock.RUH, 2);
  assert.equal(reserveStock(skus, [{ sku: 'ZZ', qty: 1 }], 'RUH').ok, false);
});
