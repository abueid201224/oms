import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { OmsStore } from '../store';
import { generate1000Skus } from '../../src/data/catalogSeeder';

const PW = 'correct-horse-battery';

async function withServer(run: (base: string, audit: AuditLog) => Promise<void>): Promise<void> {
  const auth = new AuthService({ maxFailures: 5, lockoutMs: 60_000 });
  auth.addUser('admin', PW, 'admin');
  auth.addUser('ops', PW, 'operator');
  auth.addUser('sales', PW, 'sales');
  const audit = new AuditLog();
  const store = new OmsStore({ skus: generate1000Skus(), orders: [], outbox: [] });
  const { handle } = createHandler({ store, auth, audit });
  const server: Server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, audit);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function sessionFor(base: string, username: string): Promise<string> {
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'oms' },
    body: JSON.stringify({ username, password: PW }),
  });
  assert.equal(r.status, 200, `login ${username}`);
  return (r.headers.get('set-cookie') ?? '').split(';')[0];
}

const get = (base: string, path: string, cookie?: string) =>
  fetch(`${base}${path}`, { headers: cookie ? { Cookie: cookie } : {} });

test('reports: unauthenticated requests get 401', async () => {
  await withServer(async (base) => {
    assert.equal((await get(base, '/api/reports/departments')).status, 401);
  });
});

test('reports: an operator sees only the warehouse department', async () => {
  await withServer(async (base) => {
    const cookie = await sessionFor(base, 'ops');
    const body = (await (await get(base, '/api/reports/departments', cookie)).json()) as { departments: { key: string }[] };
    assert.deepEqual(body.departments.map((d) => d.key), ['warehouse']);
  });
});

test('reports: a sales user is refused erp with 403, and the refusal is audited', async () => {
  await withServer(async (base, audit) => {
    const cookie = await sessionFor(base, 'sales');
    const r = await get(base, '/api/reports?department=erp', cookie);
    assert.equal(r.status, 403);
    const denied = audit.list(50).find((e) => e.action === 'reports.view' && e.outcome === 'denied');
    assert.ok(denied, 'denied report view must be audited');
    assert.equal(denied.target, 'erp');
  });
});

test('reports: an allowed department returns KPIs, and bad input is rejected with 400', async () => {
  await withServer(async (base, audit) => {
    const cookie = await sessionFor(base, 'sales');
    const ok = await get(base, '/api/reports?department=sales', cookie);
    assert.equal(ok.status, 200);
    const report = (await ok.json()) as { kpis: { key: string; status: string; value: number | null }[] };
    const orders = report.kpis.find((k) => k.key === 'orders_total');
    assert.equal(orders?.value, 0);
    const noData = report.kpis.find((k) => k.key === 'aov_sar');
    assert.equal(noData?.status, 'not_measured', 'no orders means no average, not zero');

    assert.equal((await get(base, '/api/reports?department=nope', cookie)).status, 400);
    const badDate = await get(base, '/api/reports?department=sales&from=2027-02-30', cookie);
    assert.equal(badDate.status, 400);
    assert.equal(((await badDate.json()) as { error: string }).error, 'invalid_filter');

    assert.ok(audit.list(50).some((e) => e.action === 'reports.view' && e.outcome === 'ok' && e.target === 'sales'));
  });
});

test('reports: CSV export has UTF-8 BOM and an attachment header; other formats are refused', async () => {
  await withServer(async (base) => {
    const cookie = await sessionFor(base, 'sales');
    const csv = await get(base, '/api/reports/export?department=sales&format=csv', cookie);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') ?? '', /^text\/csv/);
    assert.match(csv.headers.get('content-disposition') ?? '', /attachment; filename="report-sales\.csv"/);
    // text() would strip the BOM, so read the raw bytes.
    const bytes = new Uint8Array(await csv.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.equal((await get(base, '/api/reports/export?department=sales&format=pdf', cookie)).status, 400);
  });
});
