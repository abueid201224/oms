import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StoreOrder } from '../../types/catalog';
import { buildOutboxEventsForOrder, retryErpQueue } from './erpMiddleware';

const order = (id: string, skus: string[]): StoreOrder =>
  ({
    id,
    createdAt: '2026-12-31 10:00',
    items: skus.map((sku) => ({ sku, barcode: `BC-${sku}`, qty: 1, pickedQty: 0 })),
  }) as unknown as StoreOrder;

test('event ids are unique across orders created in the same millisecond', () => {
  const a = buildOutboxEventsForOrder(order('MAG-1', ['S1']), 'Odoo 17', false);
  const b = buildOutboxEventsForOrder(order('MAG-2', ['S1']), 'Odoo 17', false);
  assert.notEqual(a[0].id, b[0].id);
});

test('replaying the same order keeps the ERP reference and idempotency key', () => {
  const first = buildOutboxEventsForOrder(order('MAG-9', ['S1']), 'Oracle Fusion', false);
  const replay = buildOutboxEventsForOrder(order('MAG-9', ['S1']), 'Oracle Fusion', false);
  assert.equal(first[0].dispensingOrderId, replay[0].dispensingOrderId);
  assert.equal(first[0].idempotencyKey, replay[0].idempotencyKey);
});

test('offline outage keeps every event; recovery syncs all without losing any', () => {
  const batch = buildOutboxEventsForOrder(order('MAG-5', ['S1', 'S2']), 'SAP S/4HANA', true);
  assert.ok(batch.every((e) => e.status === 'Failed'));

  const stillDown = retryErpQueue(batch, true);
  assert.equal(stillDown.recoveredCount, 0);
  assert.equal(stillDown.updated.length, batch.length);

  const recovered = retryErpQueue(stillDown.updated, false);
  assert.equal(recovered.recoveredCount, batch.length);
  assert.equal(recovered.updated.length, batch.length);
  assert.ok(recovered.updated.every((e) => e.status === 'Synced'));
  assert.deepEqual(
    recovered.updated.map((e) => e.idempotencyKey),
    batch.map((e) => e.idempotencyKey)
  );
});
