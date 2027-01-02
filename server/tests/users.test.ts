import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { OmsStore } from '../store';
import { PERMISSION_LABELS, roleCatalog, roleProfile } from '../roles';
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from '../rbac';
import { createStaticHandler } from '../static';
import { readJsonSnapshot, writeJsonSnapshotAtomic } from '../persistence';
import { generate1000Skus } from '../../src/data/catalogSeeder';

const PW = 'correct-horse-battery';

// ---------- roles ----------

test('role catalog covers every role, and every permission has an Arabic label', () => {
  assert.deepEqual(roleCatalog().map((r) => r.role).sort(), [...ROLES].sort());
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
});

test('reporting lines point to roles that exist in the structure', () => {
  for (const r of roleCatalog()) {
    if (r.reportsTo) assert.ok(ROLES.includes(r.reportsTo), `${r.role} reports to an unknown role`);
  }
  assert.equal(roleProfile('operator').reportsTo, 'warehouse_supervisor');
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

test('ensureAdmin applies the configured password and admin role on every start', () => {
  const a = new AuthService();
  a.addUser('admin', PW, 'sales');
  a.ensureAdmin('admin', 'a-new-long-password');
  assert.equal(a.getUser('admin')?.role, 'admin');
  assert.equal(a.login('admin', 'a-new-long-password').ok, true);
  assert.equal(a.login('admin', PW).ok, false);
});

test('user file is written with owner-only permissions and read back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oms-users-'));
  const file = join(dir, 'users.json');
  writeJsonSnapshotAtomic(file, [{ username: 'x' }], 0o600);
  assert.deepEqual(readJsonSnapshot(file), [{ username: 'x' }]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readJsonSnapshot(join(dir, 'missing.json')), null);
});

test('importUsers refuses a file with the wrong shape', () => {
  const a = new AuthService();
  assert.throws(() => a.importUsers({ not: 'a list' }), /invalid_users_file/);
  assert.throws(() => a.importUsers([{ username: 'x' }]), /invalid_users_file/);
});

// ---------- static pages ----------

async function withServer(handler: (req: IncomingMessage, res: ServerResponse) => boolean) {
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
  const secret = join(tmpdir(), 'oms-secret-' + Date.now() + '.txt');
  writeFileSync(secret, 'TOP-SECRET-OUTSIDE');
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

    assert.match(await (await fetch(srv.base + '/orders/MAG-1')).text(), /INDEX/);
    assert.equal((await fetch(srv.base + '/assets/nope.js')).status, 404);
    assert.equal((await fetch(srv.base + '/favicon.ico')).status, 204);

    for (const attack of ['/..%2F..%2F' + secret.replace(/\//g, '%2F'), '/%2e%2e/%2e%2e' + secret]) {
      const body = await (await fetch(srv.base + attack)).text();
      assert.ok(!body.includes('TOP-SECRET-OUTSIDE'), `traversal leaked via ${attack}`);
    }

    assert.equal((await fetch(srv.base + '/', { method: 'POST' })).status, 405);
    assert.equal((await fetch(srv.base + '/api/whatever')).status, 599, 'api paths belong to the API router');
  } finally {
    await srv.close();
  }
});

// ---------- API: users and roles ----------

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
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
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

test('admin changes another user role, and the next request uses the new permissions', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const ops = await login(h.base, 'ops');
    assert.equal((await call(h.base, ops, 'GET', '/api/orders')).status, 200);
    const res = await call(h.base, adm, 'PATCH', '/api/users/ops', { role: 'returns_specialist' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).profile.role, 'returns_specialist');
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
    assert.equal((await call(h.base, adm, 'PATCH', '/api/users/admin', { active: false })).status, 409);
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
    assert.equal((await call(h.base, adm, 'PATCH', '/api/users/ops', { active: false })).status, 200);
    assert.equal((await call(h.base, ops, 'GET', '/api/auth/me')).status, 401);
  } finally {
    await h.close();
  }
});

test('user updates reject unknown roles, empty bodies and unknown users, and are audited', async () => {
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

test('roles endpoint is admin-only and lists all roles', async () => {
  const h = await apiHarness();
  try {
    const adm = await login(h.base, 'admin');
    const roles = await (await call(h.base, adm, 'GET', '/api/roles')).json();
    assert.equal(roles.roles.length, ROLES.length);
  } finally {
    await h.close();
  }
});
