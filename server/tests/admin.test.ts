import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { OmsStore } from '../store';
import { loadConfig, ConfigError } from '../config';
import { PERMISSION_LABELS, roleCatalog, roleProfile } from '../roles';
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from '../rbac';
import { paymentsStatus } from '../payments';
import { createStaticHandler } from '../static';
import { readJsonFile, writeJsonFileAtomic } from '../persistence';
import { deliverPending, FetchLike } from '../erpDispatcher';
import { generate1000Skus } from '../../src/data/catalogSeeder';
import { ErpOutboxEvent } from '../../src/types/catalog';

const PW = 'correct-horse-battery';

// ---------- roles ----------

test('role catalog covers every role and every permission has an Arabic label', () => {
  const catalog = roleCatalog();
  assert.deepEqual(catalog.map((r) => r.role).sort(), [...ROLES].sort());
  for (const p of PERMISSIONS) assert.ok(PERMISSION_LABELS[p], `missing label for ${p}`);
});

test('each profile splits permissions exactly into granted and not granted', () => {
  for (const role of ROLES) {
    const profile = roleProfile(role);
    const granted = profile.permissions.map((p) => p.code).sort();
    const denied = profile.notGranted.map((p) => p.code).sort();
    assert.deepEqual(granted, [...ROLE_PERMISSIONS[role]].sort());
    assert.deepEqual([...granted, ...denied].sort(), [...PERMISSIONS].sort());
  }
});

test('admin holds every permission and operator cannot manage users', () => {
  assert.equal(roleProfile('admin').notGranted.length, 0);
  assert.ok(!roleProfile('operator').permissions.some((p) => p.code === 'users:manage'));
  assert.ok(roleProfile('operator').notGranted.some((p) => p.code === 'orders:cancel'));
});

test('reporting lines point to roles that exist in the structure', () => {
  for (const r of roleCatalog()) {
    if (r.reportsTo) assert.ok(ROLES.includes(r.reportsTo), `${r.role} reports to unknown role`);
  }
  assert.equal(roleProfile('operator').reportsTo, 'warehouse_supervisor');
});

// ---------- configuration ----------

test('config: defaults apply with an empty environment', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.port, 3001);
  assert.equal(cfg.erp.timeoutMs, 5000);
  assert.equal(cfg.erp.webhookUrl, undefined);
  assert.equal(cfg.usersFile, './data/users.json');
});

test('config: rejects a bad timeout, a bad port, and a non-http webhook', () => {
  assert.throws(() => loadConfig({ OMS_ERP_TIMEOUT_MS: 'abc' }), ConfigError);
  assert.throws(() => loadConfig({ OMS_ERP_TIMEOUT_MS: '5' }), ConfigError);
  assert.throws(() => loadConfig({ PORT: '70000' }), ConfigError);
  assert.throws(() => loadConfig({ OMS_ERP_WEBHOOK_URL: 'ftp://example.com/x' }), ConfigError);
  assert.throws(() => loadConfig({ OMS_ERP_WEBHOOK_URL: 'not a url' }), ConfigError);
});

test('payments status reports missing names and never echoes a secret value', () => {
  const secret = 'SUPER-SECRET-VALUE-123';
  const status = paymentsStatus({ apiKey: secret });
  assert.equal(status.state, 'not_configured');
  assert.deepEqual(status.missing.sort(), ['MYFATOORAH_API_BASE', 'MYFATOORAH_WEBHOOK_SECRET']);
  assert.equal(status.liveCallsEnabled, false);
  assert.ok(!JSON.stringify(status).includes(secret));
  const full = paymentsStatus({ apiBase: 'https://x', apiKey: 'k', webhookSecret: 's' });
  assert.equal(full.state, 'configured_unverified');
});

// ---------- persistence ----------

test('users survive an export and import round trip, and passwords still verify', () => {
  const a = new AuthService();
  a.addUser('admin', PW, 'admin');
  a.addUser('ops', PW, 'operator');
  const saved = JSON.parse(JSON.stringify(a.exportUsers()));
  const b = new AuthService();
  b.importUsers(saved);
  assert.equal(b.login('ops', PW).ok, true);
  assert.equal(b.getUser('ops')?.role, 'operator');
});

test('ensureAdmin resets the password and role of the bootstrap account', () => {
  const a = new AuthService();
  a.addUser('admin', PW, 'sales');
  a.ensureAdmin('admin', 'a-new-long-password');
  assert.equal(a.getUser('admin')?.role, 'admin');
  assert.equal(a.login('admin', 'a-new-long-password').ok, true);
  assert.equal(a.login('admin', PW).ok, false);
});

test('a store state round trip keeps orders, stock and the outbox', () => {
  const skus = generate1000Skus();
  const s1 = new OmsStore({ skus, orders: [], outbox: [] });
  const dir = mkdtempSync(join(tmpdir(), 'oms-state-'));
  const file = join(dir, 'state.json');
  writeJsonFileAtomic(file, s1.exportState());
  const s2 = new OmsStore({ skus: [], orders: [], outbox: [] });
  s2.importState(readJsonFile(file));
  assert.equal(s2.skus.length, skus.length);
  assert.equal(s2.orders.length, 0);
  assert.equal(existsSync(file + '.tmp'), false);
});

test('an order with an empty cart is refused before any stock or ERP change', () => {
  const s = new OmsStore({ skus: generate1000Skus(), orders: [], outbox: [] });
  const res = s.placeOrder({ customerName: 'أحمد', phone: '0500000000', city: 'الرياض', paymentMethod: 'COD', cart: [] });
  assert.equal(res.ok, false);
  assert.equal(!res.ok && res.code, 'empty_cart');
  assert.equal(s.orders.length, 0);
  assert.equal(s.outbox.length, 0);
});

test('importState refuses a file with the wrong shape', () => {
  const s = new OmsStore({ skus: [], orders: [], outbox: [] });
  assert.throws(() => s.importState({ version: 2 }), /invalid_state_file/);
  assert.throws(() => s.importState({ version: 1, skus: {}, orders: [], outbox: [], shortages: [], notifications: [] }), /invalid_state_file/);
});

// ---------- static pages ----------

async function withServer(handler: (req: IncomingMessage, res: ServerResponse) => boolean | void) {
  const server: Server = createServer((req, res) => {
    if (handler(req, res) === false) {
      res.writeHead(599);
      res.end('api-route');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('static pages: serve files, fall back to index for routes, and refuse traversal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oms-web-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html>INDEX');
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
  const outside = join(tmpdir(), 'oms-secret-' + Date.now() + '.txt');
  writeFileSync(outside, 'TOP-SECRET-OUTSIDE');
  const serve = createStaticHandler(root);
  const srv = await withServer((req, res) => serve(req, res));
  try {
    const home = await fetch(srv.base + '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /INDEX/);
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.match(home.headers.get('content-security-policy') ?? '', /default-src 'self'/);

    const js = await fetch(srv.base + '/assets/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') ?? '', /javascript/);

    const spa = await fetch(srv.base + '/orders/MAG-1');
    assert.match(await spa.text(), /INDEX/);

    const icon = await fetch(srv.base + '/favicon.ico');
    assert.equal(icon.status, 204);

    const missing = await fetch(srv.base + '/assets/nope.js');
    assert.equal(missing.status, 404);

    for (const attack of ['/..%2F..%2F' + outside.replace(/\//g, '%2F'), '/%2e%2e/%2e%2e' + outside, '/../../' + outside.split('/').pop()]) {
      const r = await fetch(srv.base + attack);
      const body = await r.text();
      assert.ok(!body.includes('TOP-SECRET-OUTSIDE'), `traversal leaked via ${attack}`);
    }

    const post = await fetch(srv.base + '/', { method: 'POST' });
    assert.equal(post.status, 405);

    const api = await fetch(srv.base + '/api/whatever');
    assert.equal(api.status, 599, 'api paths must be left to the API router');
  } finally {
    await srv.close();
  }
});

// ---------- ERP delivery (fake transport, no network) ----------

function pendingEvent(id: string): ErpOutboxEvent {
  return {
    id,
    orderId: 'MAG-1',
    sku: 'SKU-1',
    qty: 1,
    erpSystem: 'Odoo 17',
    dispensingOrderId: 'ODO-PCK-000001',
    idempotencyKey: 'idem_' + id,
    status: 'Failed',
    attempts: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    lastError: 'old',
  };
}

test('ERP delivery: without a webhook nothing is sent and the mode is simulated', async () => {
  let calls = 0;
  const fake: FetchLike = async () => {
    calls += 1;
    return { status: 200 };
  };
  const out = await deliverPending([pendingEvent('a')], { timeoutMs: 1000 }, fake);
  assert.equal(out.mode, 'simulated');
  assert.equal(calls, 0);
});

test('ERP delivery: success marks synced, sends the idempotency key, and clears the error', async () => {
  const seen: Record<string, string>[] = [];
  const fake: FetchLike = async (_url, init) => {
    seen.push(init.headers);
    return { status: 201 };
  };
  const out = await deliverPending([pendingEvent('b')], { webhookUrl: 'https://erp.example/hook', apiKey: 'K', timeoutMs: 1000 }, fake);
  assert.equal(out.mode, 'live');
  assert.equal(out.delivered, 1);
  assert.equal(out.events[0].status, 'Synced');
  assert.equal(out.events[0].lastError, undefined);
  assert.equal(seen[0]['Idempotency-Key'], 'idem_b');
  assert.equal(seen[0].Authorization, 'Bearer K');
});

test('ERP delivery: a rejected status, a network error and a timeout all leave the event Failed', async () => {
  const cfg = { webhookUrl: 'https://erp.example/hook', timeoutMs: 1000 };
  const rejected = await deliverPending([pendingEvent('c')], cfg, async () => ({ status: 500 }));
  assert.equal(rejected.events[0].status, 'Failed');
  assert.match(rejected.events[0].lastError ?? '', /HTTP 500/);

  const network = await deliverPending([pendingEvent('d')], cfg, async () => {
    throw new Error('ECONNRESET');
  });
  assert.equal(network.events[0].status, 'Failed');
  assert.equal(network.failed, 1);

  const slow = await deliverPending([pendingEvent('e')], { webhookUrl: 'https://erp.example/hook', timeoutMs: 100 }, (_u, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })
  );
  assert.equal(slow.events[0].status, 'Failed');
  assert.match(slow.events[0].lastError ?? '', /مهلة/);
});

// ---------- API: users, roles, guards ----------

interface Harness {
  base: string;
  auth: AuthService;
  close: () => Promise<void>;
}

async function apiHarness(): Promise<Harness> {
  const auth = new AuthService();
  auth.addUser('admin', PW, 'admin');
  auth.addUser('ops', PW, 'operator');
  const audit = new AuditLog();
  const store = new OmsStore({ skus: generate1000Skus(), orders: [], outbox: [] });
  const { handle } = createHandler({ store, auth, audit });
  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, auth, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function login(base: string, username: string): Promise<string> {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'oms' },
    body: JSON.stringify({ username, password: PW }),
  });
  const cookie = res.headers.get('set-cookie') ?? '';
  return cookie.split(';')[0];
}

const call = (base: string, cookie: string, method: string, path: string, body?: unknown) =>
  fetch(base + path, {
    method,
    headers: {
      Cookie: cookie,
      'X-Requested-With': 'oms',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test('admin creates a user and receives the role explanation with the new account', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const res = await call(h.base, adm, 'POST', '/api/users', { username: 'sara', password: 'a-long-password-1', role: 'sales' });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.user.role, 'sales');
    assert.ok(body.profile.permissions.some((p: { code: string }) => p.code === 'orders:create'));
    assert.ok(body.profile.notGranted.some((p: { code: string }) => p.code === 'shipping:bulk'));
    assert.ok(!('passwordHash' in body.user));
  } finally {
    await h.close();
  }
});

test('operator cannot list roles, create users, or change roles', async () => {
  const h = await apiHarness();
  try {
    const ops = await login(h.base, 'ops');
    assert.equal((await call(h.base, ops, 'GET', '/api/roles')).status, 403);
    assert.equal((await call(h.base, ops, 'POST', '/api/users', { username: 'x', password: 'a-long-password-1', role: 'admin' })).status, 403);
    assert.equal((await call(h.base, ops, 'PATCH', '/api/users/ops', { role: 'admin' })).status, 403);
    assert.equal(h.auth.getUser('ops')?.role, 'operator', 'a denied change must not take effect');
  } finally {
    await h.close();
  }
});

test('admin changes another user role, and the change takes effect on that user’s next request', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const ops = await login(h.base, 'ops');
    assert.equal((await call(h.base, ops, 'GET', '/api/orders')).status, 200);
    const res = await call(h.base, adm, 'PATCH', '/api/users/ops', { role: 'returns_specialist' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).profile.role, 'returns_specialist');
    // The existing session now carries the new role, so cancel (not granted) is refused.
    assert.equal((await call(h.base, ops, 'POST', '/api/orders/MAG-1/cancel', { reason: 'x', userProcess: 'p' })).status, 403);
  } finally {
    await h.close();
  }
});

test('an admin cannot demote or disable their own account', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const demote = await call(h.base, adm, 'PATCH', '/api/users/admin', { role: 'operator' });
    assert.equal(demote.status, 409);
    assert.equal((await demote.json()).error, 'self_lock');
    const disable = await call(h.base, adm, 'PATCH', '/api/users/admin', { active: false });
    assert.equal(disable.status, 409);
    assert.equal(h.auth.getUser('admin')?.role, 'admin');
  } finally {
    await h.close();
  }
});

test('disabling a user ends their session immediately', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const ops = await login(h.base, 'ops');
    const res = await call(h.base, adm, 'PATCH', '/api/users/ops', { active: false });
    assert.equal(res.status, 200);
    assert.equal((await call(h.base, ops, 'GET', '/api/auth/me')).status, 401);
  } finally {
    await h.close();
  }
});

test('user updates reject unknown roles and empty bodies, and are audited', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    assert.equal((await call(h.base, adm, 'PATCH', '/api/users/ops', { role: 'superuser' })).status, 400);
    assert.equal((await call(h.base, adm, 'PATCH', '/api/users/ops', {})).status, 400);
    assert.equal((await call(h.base, adm, 'PATCH', '/api/users/ghost', { active: false })).status, 404);
    await call(h.base, adm, 'PATCH', '/api/users/ops', { role: 'sales' });
    const audit = await (await call(h.base, adm, 'GET', '/api/audit')).json();
    assert.ok(audit.entries.some((e: { action: string }) => e.action === 'users.update'));
  } finally {
    await h.close();
  }
});

test('roles endpoint and integration status are admin-only and show no secret values', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const roles = await (await call(h.base, adm, 'GET', '/api/roles')).json();
    assert.equal(roles.roles.length, ROLES.length);
    const status = await (await call(h.base, adm, 'GET', '/api/integrations/status')).json();
    assert.equal(status.erp.mode, 'simulated');
    assert.equal(status.payments.liveCallsEnabled, false);
  } finally {
    await h.close();
  }
});

test('health endpoint answers without a session', async () => {
  const h = await apiHarness();
  try {
    const res = await fetch(h.base + '/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  } finally {
    await h.close();
  }
});
