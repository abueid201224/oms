import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { OmsStore } from '../store';
import { checkGates } from '../gates';
import { generate1000Skus } from '../../src/data/catalogSeeder';
import { SimpleSku, StoreOrder } from '../../src/types/catalog';

const PW = 'correct-horse-battery';
const PROCESS = { userProcess: 'ops-desk', fromApp: 'web' };

function makeOrder(sku: SimpleSku, id: string, over: Partial<StoreOrder> = {}): StoreOrder {
  return {
    id,
    customerId: 'CUST-1',
    customerName: 'عميل تجريبي',
    phone: '0500000000',
    city: 'الرياض',
    status: 'Pending',
    paymentMethod: 'مدى',
    totalSar: sku.priceSar,
    carrier: 'SMSA',
    awbNumber: 'AWB-' + id,
    invoiceNumber: 'INV-' + id,
    createdAt: '2026-12-31 10:00',
    items: [
      {
        sku: sku.sku,
        barcode: sku.barcode,
        modelName: sku.modelName,
        colorName: sku.colorName,
        size: sku.size,
        qty: 1,
        pickedQty: 0,
        unitPriceSar: sku.priceSar,
        warehouse: 'RUH',
      },
    ],
    ...over,
  };
}

interface Harness {
  base: string;
  store: OmsStore;
  audit: AuditLog;
  cookies: Record<string, string>;
  close: () => Promise<void>;
}

async function setup(orders: (skus: SimpleSku[]) => StoreOrder[]): Promise<Harness> {
  const auth = new AuthService({ maxFailures: 5, lockoutMs: 60_000 });
  auth.addUser('ops', PW, 'operator');
  auth.addUser('sup', PW, 'warehouse_supervisor');
  auth.addUser('sales', PW, 'sales');
  auth.addUser('mgr', PW, 'warehouse_manager');
  const audit = new AuditLog();
  const skus = generate1000Skus();
  const store = new OmsStore({ skus, orders: orders(skus), outbox: [] });
  const { handle } = createHandler({ store, auth, audit });
  const server: Server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    audit,
    cookies: {},
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function login(h: Harness, username: string): Promise<void> {
  const res = await fetch(h.base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'oms' },
    body: JSON.stringify({ username, password: PW }),
  });
  assert.equal(res.status, 200);
  h.cookies[username] = res.headers.get('set-cookie')!.split(';')[0];
}

async function call(
  h: Harness,
  as: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Cookie: h.cookies[as] };
  if (method !== 'GET') headers['X-Requested-With'] = 'oms';
  const res = await fetch(h.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}

async function waitJob(h: Harness, as: string, id: string): Promise<any> {
  for (let i = 0; i < 200; i++) {
    const r = await call(h, as, 'GET', '/api/jobs/' + id);
    if (r.json.job.status === 'done') return r.json.job;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('job did not finish');
}

const resultFor = (job: any, id: string) => job.results.find((r: any) => r.orderId === id);

test('gates: user process, from-app and status conflict behave as specified', () => {
  const sku = generate1000Skus()[0];
  const order = makeOrder(sku, 'G-1', { status: 'Completed', shippingStatus: 'Ajex - Ready For Delivery' });
  const issues = checkGates(order, 'hold', {});
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('user_process_missing'));
  assert.ok(codes.includes('status_shipping_conflict'));
  assert.ok(codes.includes('from_app_missing'));
  assert.equal(issues.find((i) => i.code === 'from_app_missing')!.blocking, false);
  assert.equal(checkGates(order, 'hold', PROCESS).filter((i) => i.blocking).length, 2);
});

test('cancel: refused without a reason or a process, allowed for supervisor, restocks unpicked units', async () => {
  const h = await setup((skus) => [makeOrder(skus[0], 'MAG-C1')]);
  try {
    await login(h, 'ops');
    await login(h, 'sup');
    const sku = h.store.skus[0];
    const stockBefore = sku.stock.RUH;

    const denied = await call(h, 'ops', 'POST', '/api/orders/MAG-C1/cancel', { reason: 'x', ...PROCESS });
    assert.equal(denied.status, 403);

    const noReason = await call(h, 'sup', 'POST', '/api/orders/MAG-C1/cancel', PROCESS);
    assert.equal(noReason.json.error, 'reason_required');

    const noProcess = await call(h, 'sup', 'POST', '/api/orders/MAG-C1/cancel', { reason: 'العميل طلب الإلغاء' });
    assert.equal(noProcess.json.error, 'user_process_missing');

    const ok = await call(h, 'sup', 'POST', '/api/orders/MAG-C1/cancel', { reason: 'العميل طلب الإلغاء', ...PROCESS });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.order.status, 'Cancelled');
    assert.equal(h.store.skus[0].stock.RUH, stockBefore + 1);

    const again = await call(h, 'sup', 'POST', '/api/orders/MAG-C1/cancel', { reason: 'مرة أخرى', ...PROCESS });
    assert.equal(again.json.error, 'already_cancelled');
  } finally {
    await h.close();
  }
});

test('hold blocks shipping; a partial batch reports every order', async () => {
  const h = await setup((skus) => [
    makeOrder(skus[1], 'MAG-H1'),
    makeOrder(skus[2], 'MAG-H2'),
    makeOrder(skus[3], 'MAG-H3', { phone: '' }),
  ]);
  try {
    await login(h, 'ops');
    const held = await call(h, 'ops', 'POST', '/api/orders/MAG-H1/hold', PROCESS);
    assert.equal(held.status, 200);
    assert.equal(held.json.order.onHold, true);

    const sub = await call(h, 'ops', 'POST', '/api/jobs/shipping', {
      orderIds: ['MAG-H1', 'MAG-H2', 'MAG-H3', 'MAG-MISSING'],
      carrier: 'Ajex',
      idempotencyKey: 'batch-1',
      ...PROCESS,
    });
    assert.equal(sub.status, 202);
    const job = await waitJob(h, 'ops', sub.json.job.id);
    assert.equal(job.total, 4);
    assert.equal(resultFor(job, 'MAG-H1').code, 'on_hold');
    assert.equal(resultFor(job, 'MAG-H2').status, 'ok');
    assert.equal(resultFor(job, 'MAG-H3').code, 'mobile_missing');
    assert.equal(resultFor(job, 'MAG-MISSING').code, 'not_found');
    assert.equal(h.store.orders.find((o) => o.id === 'MAG-H2')!.shippingStatus, 'Ajex - Ready For Delivery');

    const unheld = await call(h, 'ops', 'POST', '/api/orders/MAG-H1/unhold', PROCESS);
    assert.equal(unheld.json.order.onHold, false);
  } finally {
    await h.close();
  }
});

test('shipping job is idempotent: same key returns the same job, re-run skips shipped orders', async () => {
  const h = await setup((skus) => [makeOrder(skus[4], 'MAG-I1')]);
  try {
    await login(h, 'ops');
    const body = { orderIds: ['MAG-I1'], carrier: 'Aramex', idempotencyKey: 'same-key', ...PROCESS };
    const first = await call(h, 'ops', 'POST', '/api/jobs/shipping', body);
    const second = await call(h, 'ops', 'POST', '/api/jobs/shipping', body);
    assert.equal(first.status, 202);
    assert.equal(second.status, 200);
    assert.equal(second.json.created, false);
    assert.equal(second.json.job.id, first.json.job.id);
    await waitJob(h, 'ops', first.json.job.id);

    const rerun = await call(h, 'ops', 'POST', '/api/jobs/shipping', { ...body, idempotencyKey: 'new-key' });
    const job = await waitJob(h, 'ops', rerun.json.job.id);
    assert.equal(resultFor(job, 'MAG-I1').code, 'already_shipped');
    assert.equal(resultFor(job, 'MAG-I1').status, 'skipped');
  } finally {
    await h.close();
  }
});

test('label job: refuses unshipped orders, prints for shipped ones', async () => {
  const h = await setup((skus) => [makeOrder(skus[5], 'MAG-L1'), makeOrder(skus[6], 'MAG-L2')]);
  try {
    await login(h, 'ops');
    const ship = await call(h, 'ops', 'POST', '/api/jobs/shipping', {
      orderIds: ['MAG-L2'], carrier: 'SMSA', idempotencyKey: 'ship-l2', ...PROCESS,
    });
    await waitJob(h, 'ops', ship.json.job.id);
    const sub = await call(h, 'ops', 'POST', '/api/jobs/labels', {
      orderIds: ['MAG-L1', 'MAG-L2'], idempotencyKey: 'lbl-1', ...PROCESS,
    });
    const job = await waitJob(h, 'ops', sub.json.job.id);
    assert.equal(resultFor(job, 'MAG-L1').code, 'not_shipped');
    assert.equal(resultFor(job, 'MAG-L2').message, 'LBL-AWB-MAG-L2');
  } finally {
    await h.close();
  }
});

test('input and permission guards: sales cannot ship; bad carrier, missing process and oversize batches are refused', async () => {
  const h = await setup((skus) => [makeOrder(skus[7], 'MAG-G1')]);
  try {
    await login(h, 'ops');
    await login(h, 'sales');
    const base = { orderIds: ['MAG-G1'], idempotencyKey: 'k', ...PROCESS };
    assert.equal((await call(h, 'sales', 'POST', '/api/jobs/shipping', { ...base, carrier: 'SMSA' })).status, 403);
    assert.equal((await call(h, 'ops', 'POST', '/api/jobs/shipping', { ...base, carrier: 'DHL' })).json.error, 'invalid_carrier');
    assert.equal((await call(h, 'ops', 'POST', '/api/jobs/shipping', { ...base, carrier: 'SMSA', userProcess: '' })).status, 400);
    const big = Array.from({ length: 301 }, (_, i) => 'MAG-X' + i);
    assert.equal((await call(h, 'ops', 'POST', '/api/jobs/shipping', { ...base, orderIds: big, carrier: 'SMSA' })).status, 400);
  } finally {
    await h.close();
  }
});

test('audit chain stays valid and records every job with its counts', async () => {
  const h = await setup((skus) => [makeOrder(skus[8], 'MAG-A1')]);
  try {
    await login(h, 'ops');
    const sub = await call(h, 'ops', 'POST', '/api/jobs/shipping', {
      orderIds: ['MAG-A1'], carrier: 'BARQ', idempotencyKey: 'audit-1', ...PROCESS,
    });
    await waitJob(h, 'ops', sub.json.job.id);
    const verify = h.audit.verify();
    assert.equal(verify.ok, true);
    const entry = h.audit.rawEntries().find((e) => e.action === 'job.shipping');
    assert.ok(entry, 'job.shipping entry exists');
    assert.equal(entry!.detail.ok, 1);
    assert.equal(entry!.detail.failed, 0);
    assert.equal(entry!.detail.carrier, 'BARQ');
  } finally {
    await h.close();
  }
});

test("ERP retry: operator refused, manager allowed and audited", async () => {
  const h = await setup((skus) => [makeOrder(skus[9], "MAG-E1")]);
  try {
    await login(h, "ops");
    await login(h, "mgr");
    assert.equal((await call(h, "ops", "POST", "/api/erp/retry")).status, 403);
    const ok = await call(h, "mgr", "POST", "/api/erp/retry");
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.json.recoveredCount, "number");
    assert.equal(typeof ok.json.stillFailed, "number");
    assert.ok(h.audit.rawEntries().some((e) => e.action === "erp.retry" && e.outcome === "ok"));
  } finally {
    await h.close();
  }
});

test("orders page: envelope with total, page size capped at 300", async () => {
  const h = await setup((skus) => [
    makeOrder(skus[10], "MAG-P1"),
    makeOrder(skus[11], "MAG-P2"),
    makeOrder(skus[12], "MAG-P3"),
  ]);
  try {
    await login(h, "sales");
    const page = await call(h, "sales", "GET", "/api/orders?limit=2&offset=0");
    assert.equal(page.status, 200);
    assert.equal(page.json.total, 3);
    assert.equal(page.json.orders.length, 2);
    assert.equal(page.json.limit, 2);
    const capped = await call(h, "sales", "GET", "/api/orders?limit=9999");
    assert.equal(capped.json.limit, 300);
    const tail = await call(h, "sales", "GET", "/api/orders?limit=2&offset=2");
    assert.equal(tail.json.orders.length, 1);
  } finally {
    await h.close();
  }
});
