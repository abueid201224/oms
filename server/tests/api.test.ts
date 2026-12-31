import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { OmsStore } from '../store';
import { generate1000Skus } from '../../src/data/catalogSeeder';
import { SimpleSku } from '../../src/types/catalog';

const PW = 'correct-horse-battery';

interface Harness {
  base: string;
  auth: AuthService;
  audit: AuditLog;
  store: OmsStore;
  close: () => Promise<void>;
  cookies: Record<string, string>;
}

async function setup(seedSkus?: SimpleSku[]): Promise<Harness> {
  const auth = new AuthService({ maxFailures: 5, lockoutMs: 60_000 });
  auth.addUser('admin', PW, 'admin');
  auth.addUser('ops', PW, 'operator');
  auth.addUser('supervisor', PW, 'warehouse_supervisor');
  auth.addUser('sales', PW, 'sales');
  const audit = new AuditLog();
  const skus = seedSkus ?? generate1000Skus();
  const store = new OmsStore({ skus, orders: [], outbox: [] });
  const { handle } = createHandler({ store, auth, audit });
  const server: Server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    auth,
    audit,
    store,
    cookies: {},
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function call(
  h: Harness,
  method: string,
  path: string,
  opts: { body?: unknown; as?: string; csrf?: boolean } = {}
): Promise<{ status: number; json: any; setCookie: string | null }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.csrf !== false && method !== 'GET') headers['X-Requested-With'] = 'oms';
  if (opts.as && h.cookies[opts.as]) headers.Cookie = h.cookies[opts.as];
  const res = await fetch(h.base + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, setCookie: res.headers.get('set-cookie') };
}

async function login(h: Harness, username: string): Promise<void> {
  const r = await call(h, 'POST', '/api/auth/login', { body: { username, password: PW } });
  assert.equal(r.status, 200, `login ${username}`);
  const cookie = (r.setCookie ?? '').split(';')[0];
  h.cookies[username] = cookie;
}

const customer = (cart: { sku: string; qty: number }[], phone = '0551234567') => ({
  customerName: 'عميل اختبار',
  phone,
  city: 'الرياض',
  paymentMethod: 'مدى',
  cart,
});

test('wrong password is refused, and repeated failures lock the account even for the right password', async () => {
  const h = await setup();
  try {
    for (let i = 0; i < 4; i += 1) {
      const r = await call(h, 'POST', '/api/auth/login', { body: { username: 'ops', password: 'wrong-wrong-wrong' } });
      assert.equal(r.status, 401);
      assert.equal(r.json.error, 'invalid');
    }
    const fifth = await call(h, 'POST', '/api/auth/login', { body: { username: 'ops', password: 'wrong-wrong-wrong' } });
    assert.equal(fifth.status, 423);
    const correct = await call(h, 'POST', '/api/auth/login', { body: { username: 'ops', password: PW } });
    assert.equal(correct.status, 423, 'lockout must hold even with the correct password');
  } finally {
    await h.close();
  }
});

test('protected endpoints return 401 without a session', async () => {
  const h = await setup();
  try {
    assert.equal((await call(h, 'GET', '/api/state')).status, 401);
    assert.equal((await call(h, 'POST', '/api/orders', { body: customer([]) })).status, 401);
    assert.equal((await call(h, 'GET', '/api/audit')).status, 401);
  } finally {
    await h.close();
  }
});

test('session cookie is HttpOnly and SameSite=Strict', async () => {
  const h = await setup();
  try {
    const r = await call(h, 'POST', '/api/auth/login', { body: { username: 'ops', password: PW } });
    assert.match(r.setCookie ?? '', /HttpOnly/);
    assert.match(r.setCookie ?? '', /SameSite=Strict/);
  } finally {
    await h.close();
  }
});

test('state-changing requests without the CSRF header are refused', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    const r = await call(h, 'POST', '/api/orders', { body: customer([]), as: 'sales', csrf: false });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'csrf_header_missing');
  } finally {
    await h.close();
  }
});

test('an operator cannot create orders; the denial is audited with the required permission', async () => {
  const h = await setup();
  try {
    await login(h, 'ops');
    const r = await call(h, 'POST', '/api/orders', { body: customer([]), as: 'ops' });
    assert.equal(r.status, 403);
    assert.equal(r.json.required, 'orders:create');
    const denied = h.audit.rawEntries().find((e) => e.outcome === 'denied');
    assert.ok(denied);
    assert.equal(denied.actor, 'ops');
    assert.equal(denied.action, 'order.create');
  } finally {
    await h.close();
  }
});

test('parallel checkouts for the last unit: exactly one succeeds and stock never goes negative', async () => {
  const skus = generate1000Skus();
  const target = skus[0];
  target.stock = { RUH: 1, JED: 0, DMM: 0 };
  const h = await setup(skus);
  try {
    await login(h, 'sales');
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        call(h, 'POST', '/api/orders', { body: customer([{ sku: target.sku, qty: 1 }]), as: 'sales' })
      )
    );
    const created = results.filter((r) => r.status === 201).length;
    const refused = results.filter((r) => r.status === 409 && r.json.error === 'oversell').length;
    assert.equal(created, 1);
    assert.equal(refused, 19);
    const after = h.store.skus.find((s) => s.sku === target.sku)!;
    assert.equal(after.stock.RUH + after.stock.JED + after.stock.DMM, 0);
  } finally {
    await h.close();
  }
});

test('a cart with two lines for the same SKU cannot exceed stock over HTTP', async () => {
  const skus = generate1000Skus();
  skus[0].stock = { RUH: 1, JED: 0, DMM: 0 };
  const h = await setup(skus);
  try {
    await login(h, 'sales');
    const r = await call(h, 'POST', '/api/orders', {
      body: customer([{ sku: skus[0].sku, qty: 1 }, { sku: skus[0].sku, qty: 1 }]),
      as: 'sales',
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'oversell');
  } finally {
    await h.close();
  }
});

test('duplicate barcode scan is refused over HTTP and both attempts are audited', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    await login(h, 'ops');
    const sku = h.store.skus.find((s) => s.stock.RUH > 0)!;
    const created = await call(h, 'POST', '/api/orders', { body: customer([{ sku: sku.sku, qty: 1 }]), as: 'sales' });
    assert.equal(created.status, 201);
    const orderId: string = created.json.order.id;
    const first = await call(h, 'POST', `/api/orders/${orderId}/scan`, { body: { barcode: sku.barcode }, as: 'ops' });
    assert.equal(first.status, 200);
    const second = await call(h, 'POST', `/api/orders/${orderId}/scan`, { body: { barcode: sku.barcode }, as: 'ops' });
    assert.equal(second.status, 409);
    assert.equal(second.json.error, 'scan_rejected');
    const scans = h.audit.rawEntries().filter((e) => e.action === 'pick.scan');
    assert.deepEqual(scans.map((e) => e.outcome), ['ok', 'failed']);
  } finally {
    await h.close();
  }
});

test('shortage: operator is refused; supervisor needs a listed reason; approval queues returns and customer notices', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    await login(h, 'ops');
    await login(h, 'supervisor');
    const sku = h.store.skus.find((s) => s.stock.RUH >= 2)!;
    const created = await call(h, 'POST', '/api/orders', { body: customer([{ sku: sku.sku, qty: 2 }]), as: 'sales' });
    const orderId: string = created.json.order.id;
    const totalBefore: number = created.json.order.totalSar;

    const denied = await call(h, 'POST', `/api/orders/${orderId}/shortage`, {
      body: { sku: sku.sku, missingQty: 1, reason: 'damaged' }, as: 'ops',
    });
    assert.equal(denied.status, 403);

    const badReason = await call(h, 'POST', `/api/orders/${orderId}/shortage`, {
      body: { sku: sku.sku, missingQty: 1, reason: 'bored' }, as: 'supervisor',
    });
    assert.equal(badReason.status, 409);
    assert.equal(badReason.json.error, 'invalid_reason');

    const ok = await call(h, 'POST', `/api/orders/${orderId}/shortage`, {
      body: { sku: sku.sku, missingQty: 1, reason: 'damaged' }, as: 'supervisor',
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.shortage.approvedBy, 'supervisor');
    const order = h.store.orders.find((o) => o.id === orderId)!;
    assert.equal(order.items[0].qty, 1);
    assert.ok(order.totalSar < totalBefore);
    const targets = h.store.notifications.map((n) => n.to).sort();
    assert.deepEqual(targets, ['customer', 'returns_specialist']);
  } finally {
    await h.close();
  }
});

test('audit log hides passwords and customer contact data, and its chain verifies', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    await call(h, 'POST', '/api/orders', { body: customer([{ sku: h.store.skus[0].sku, qty: 1 }], '0559998877'), as: 'sales' });
    await login(h, 'admin');
    const r = await call(h, 'GET', '/api/audit', { as: 'admin' });
    assert.equal(r.status, 200);
    assert.equal(r.json.verify.ok, true);
    const dump = JSON.stringify(h.audit.rawEntries());
    assert.equal(dump.includes(PW), false);
    assert.equal(dump.includes('0559998877'), false);
    assert.equal(dump.includes('عميل اختبار'), false);
  } finally {
    await h.close();
  }
});

test('editing any stored audit entry breaks the chain at that entry', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    await call(h, 'POST', '/api/orders', { body: customer([{ sku: h.store.skus[0].sku, qty: 1 }]), as: 'sales' });
    await call(h, 'POST', '/api/orders', { body: customer([{ sku: h.store.skus[1].sku, qty: 1 }]), as: 'sales' });
    assert.equal(h.audit.verify().ok, true);
    h.audit.rawEntries()[1].outcome = 'ok';
    h.audit.rawEntries()[0].outcome = 'failed';
    const v = h.audit.verify();
    assert.equal(v.ok, false);
    assert.ok((v.brokenAt ?? 0) >= 1);
  } finally {
    await h.close();
  }
});

test('sales cannot read the audit log; admin can', async () => {
  const h = await setup();
  try {
    await login(h, 'sales');
    await login(h, 'admin');
    assert.equal((await call(h, 'GET', '/api/audit', { as: 'sales' })).status, 403);
    assert.equal((await call(h, 'GET', '/api/audit', { as: 'admin' })).status, 200);
  } finally {
    await h.close();
  }
});

test('logout ends the session; a deactivated user loses access at once', async () => {
  const h = await setup();
  try {
    await login(h, 'ops');
    assert.equal((await call(h, 'GET', '/api/state', { as: 'ops' })).status, 200);
    await call(h, 'POST', '/api/auth/logout', { as: 'ops' });
    assert.equal((await call(h, 'GET', '/api/state', { as: 'ops' })).status, 401);

    await login(h, 'sales');
    h.auth.deactivate('sales');
    assert.equal((await call(h, 'GET', '/api/state', { as: 'sales' })).status, 401);
  } finally {
    await h.close();
  }
});

test('user creation is admin-only and enforces a minimum password length', async () => {
  const h = await setup();
  try {
    await login(h, 'supervisor');
    await login(h, 'admin');
    const body = { username: 'newbie', password: PW, role: 'operator' };
    assert.equal((await call(h, 'POST', '/api/users', { body, as: 'supervisor' })).status, 403);
    const short = await call(h, 'POST', '/api/users', { body: { ...body, password: 'short' }, as: 'admin' });
    assert.equal(short.status, 409);
    assert.equal(short.json.error, 'password_too_short');
    const created = await call(h, 'POST', '/api/users', { body, as: 'admin' });
    assert.equal(created.status, 201);
    assert.equal(created.json.user.passwordHash, undefined);
  } finally {
    await h.close();
  }
});
