/**
 * Open-loop load test for the OMS API.
 * Requests arrive at a fixed rate regardless of response time, so slow responses show up as latency and
 * queueing instead of being hidden by fewer requests.
 *
 * Env: RATE (orders/s, default 25), DURATION_S (default 60), MAX_INFLIGHT (default 300), LOADTEST_PORT (default 3900).
 * Exit code 0 only if every correctness invariant and performance target in targets.json holds.
 */
import { spawn, ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

const RATE = Number(process.env.RATE ?? 25);
const DURATION_S = Number(process.env.DURATION_S ?? 60);
const MAX_INFLIGHT = Number(process.env.MAX_INFLIGHT ?? 300);
const PORT = Number(process.env.LOADTEST_PORT ?? 3900);
const BASE = `http://127.0.0.1:${PORT}`;
const PW = randomBytes(12).toString('base64url') + 'Aa1';
const targets = JSON.parse(readFileSync(join(import.meta.dirname, 'targets.json'), 'utf8'));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10;
};

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    try {
      await fetch(`${BASE}/api/auth/me`);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error('server did not start');
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'oms-load-'));
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      OMS_ADMIN_PASSWORD: PW,
      OMS_AUDIT_FILE: join(dir, 'audit.jsonl'),
      OMS_STATE_FILE: join(dir, 'oms-state.json'),
      OMS_JOBS_FILE: join(dir, 'jobs.json'),
      OMS_USERS_FILE: join(dir, 'users.json'),
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));
  try {
    await waitForServer();

    const cookies: Record<string, string> = {};
    const req = async (method: string, path: string, body?: unknown, as?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (method !== 'GET') headers['X-Requested-With'] = 'oms';
      if (as) headers.Cookie = cookies[as];
      const t0 = performance.now();
      const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const ms = performance.now() - t0;
      const text = await res.text();
      return { status: res.status, ms, json: text ? JSON.parse(text) : null, setCookie: res.headers.get('set-cookie') };
    };
    const loginAs = async (username: string, password: string) => {
      const r = await req('POST', '/api/auth/login', { username, password });
      if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status}`);
      cookies[username] = (r.setCookie ?? '').split(';')[0];
    };

    await loginAs('admin', PW);
    const pwSales = PW + 'sales';
    const pwOps = PW + 'ops';
    for (const [u, p, role] of [['loadsales', pwSales, 'sales'], ['loadops', pwOps, 'operator']] as const) {
      const r = await req('POST', '/api/users', { username: u, password: p, role }, 'admin');
      if (r.status !== 201) throw new Error(`create ${u} failed: ${r.status}`);
      await loginAs(u, p);
    }
    let loginCount = 3;

    const initial = (await req('GET', '/api/state', undefined, 'admin')).json;
    const initialStock = new Map<string, number>();
    for (const s of initial.skus as any[]) initialStock.set(s.sku, s.stock.RUH + s.stock.JED + s.stock.DMM);
    const totalOf = (s: any) => s.stock.RUH + s.stock.JED + s.stock.DMM;
    const sellable = (initial.skus as any[]).filter((s) => totalOf(s) >= 2);
    // Hot SKUs: the five with the least stock, so a share of carts really contends for the last units.
    const hot = (initial.skus as any[]).filter((s) => totalOf(s) >= 1).sort((a, b) => totalOf(a) - totalOf(b)).slice(0, 5);
    const HOT_SHARE = Number(process.env.HOT_SHARE ?? 0.3);
    const totalUnitsAtStart = [...initialStock.values()].reduce((a, b) => a + b, 0);

    const checkoutMs: number[] = [];
    const scanMs: number[] = [];
    const counts = { checkoutAttempts: 0, checkoutCreated: 0, checkoutOversell: 0, checkoutOther4xx: 0, serverErrors: 0, networkErrors: 0, scanAttempts: 0, scanOk: 0, scanRejected: 0, dropped: 0 };
    const createdLines = new Map<string, number>();
    const createdOrderIds: string[] = [];
    const pending = new Set<Promise<void>>();
    let seq = 0;

    const oneOrder = async () => {
      const n = 1 + Math.floor(Math.random() * 3);
      const cart: { sku: string; qty: number }[] = [];
      for (let i = 0; i < n; i += 1) {
        const pool = Math.random() < HOT_SHARE ? hot : sellable;
        const s = pool[Math.floor(Math.random() * pool.length)];
        cart.push({ sku: s.sku, qty: 1 });
      }
      counts.checkoutAttempts += 1;
      seq += 1;
      let r;
      try {
        r = await req('POST', '/api/orders', {
          customerName: `عميل حمل ${seq}`, phone: `05${String(10000000 + seq).slice(-8)}`, city: 'الرياض',
          paymentMethod: 'مدى', cart,
        }, 'loadsales');
      } catch {
        counts.networkErrors += 1;
        return;
      }
      checkoutMs.push(r.ms);
      if (r.status === 201) {
        counts.checkoutCreated += 1;
        createdOrderIds.push(r.json.order.id);
        for (const line of r.json.order.items) createdLines.set(line.sku, (createdLines.get(line.sku) ?? 0) + line.qty);
        // Pick the first line with the operator, as the warehouse would.
        const line = r.json.order.items[0];
        counts.scanAttempts += 1;
        try {
          const sc = await req('POST', `/api/orders/${r.json.order.id}/scan`, { barcode: line.barcode }, 'loadops');
          scanMs.push(sc.ms);
          if (sc.status === 200) counts.scanOk += 1;
          else if (sc.status === 409) counts.scanRejected += 1;
          else counts.serverErrors += sc.status >= 500 ? 1 : 0;
        } catch {
          counts.networkErrors += 1;
        }
      } else if (r.status === 409 && r.json.error === 'oversell') {
        counts.checkoutOversell += 1;
      } else if (r.status >= 500) {
        counts.serverErrors += 1;
      } else {
        counts.checkoutOther4xx += 1;
      }
    };

    // Open loop: fire at the target rate; drop (and count) only if the in-flight cap is reached.
    const start = Date.now();
    const end = start + DURATION_S * 1000;
    const interval = 1000 / RATE;
    let nextAt = start;
    while (Date.now() < end) {
      const now = Date.now();
      if (now < nextAt) {
        await sleep(Math.min(nextAt - now, 5));
        continue;
      }
      nextAt += interval;
      if (pending.size >= MAX_INFLIGHT) {
        counts.dropped += 1;
        continue;
      }
      const p = oneOrder().finally(() => pending.delete(p));
      pending.add(p);
    }
    await Promise.all(pending);
    const elapsedS = (Date.now() - start) / 1000;

    // ---- invariants, read back from the server ----
    const finalState = (await req('GET', '/api/state', undefined, 'admin')).json;
    const finalStock = new Map<string, number>();
    for (const s of finalState.skus as any[]) finalStock.set(s.sku, s.stock.RUH + s.stock.JED + s.stock.DMM);

    let negativeStock = 0;
    let conservationMismatch = 0;
    let oversellViolations = 0;
    for (const [sku, start0] of initialStock) {
      const now = finalStock.get(sku) ?? 0;
      if (now < 0) negativeStock += 1;
      const taken = createdLines.get(sku) ?? 0;
      // Units sold for a SKU can never exceed what it started with.
      if (taken > start0) oversellViolations += 1;
      if (start0 - now !== taken) conservationMismatch += 1;
    }
    const ordersInState = new Set((finalState.orders as any[]).map((o) => o.id));
    // Created ids must all be present, and must not repeat. Seed orders are excluded on purpose.
    const createdMissing = createdOrderIds.filter((id) => !ordersInState.has(id)).length;
    const createdRepeats = createdOrderIds.length - new Set(createdOrderIds).size;
    const duplicateOrderIds = createdMissing + createdRepeats;
    const outbox = finalState.outbox as any[];
    const totalLinesCreated = [...createdLines.values()].length; // lines per SKU, not per order
    const expectedOutboxEvents = (finalState.orders as any[]).reduce((n, o) => n + o.items.length, 0);
    const lostOutboxEvents = expectedOutboxEvents - outbox.length;
    const outboxIdsUnique = new Set(outbox.map((e) => e.id)).size === outbox.length;

    const audit = (await req('GET', '/api/audit', undefined, 'admin')).json;
    const auditChainBroken = audit.verify.ok ? 0 : 1;
    const expectedAuditEvents = loginCount + 2 /* user creations */ + counts.checkoutAttempts + counts.scanAttempts;
    const auditCountMismatch = Math.abs(audit.verify.count - expectedAuditEvents) > 0 ? 1 : 0;

    const achievedRate = counts.checkoutAttempts / elapsedS;
    const serverErrorRatePct = (counts.serverErrors / Math.max(1, counts.checkoutAttempts + counts.scanAttempts)) * 100;

    const report = {
      config: { rate: RATE, durationS: DURATION_S, maxInflight: MAX_INFLIGHT, elapsedS: Math.round(elapsedS * 10) / 10, totalUnitsAtStart },
      counts,
      hotSkus: hot.map((s: any) => ({ sku: s.sku, initialStock: totalOf(s) })),
      achievedRatePerSec: Math.round(achievedRate * 10) / 10,
      latencyMs: {
        checkout: { p50: pct(checkoutMs, 50), p95: pct(checkoutMs, 95), p99: pct(checkoutMs, 99), max: pct(checkoutMs, 100), n: checkoutMs.length },
        scan: { p50: pct(scanMs, 50), p95: pct(scanMs, 95), p99: pct(scanMs, 99), max: pct(scanMs, 100), n: scanMs.length },
      },
      serverErrorRatePct: Math.round(serverErrorRatePct * 1000) / 1000,
      invariants: {
        oversell: oversellViolations,
        negativeStock,
        stockConservationMismatch: conservationMismatch,
        lostOutboxEvents,
        outboxIdsUnique: outboxIdsUnique ? 0 : 1,
        duplicateOrderIds,
        auditChainBroken,
        auditCountMismatch,
        serverErrors: counts.serverErrors,
      },
      audit: { entries: audit.verify.count, expected: expectedAuditEvents },
    };

    const c = targets.correctness;
    const p = targets.performance;
    const checks = [
      ['oversell (checkouts that succeeded beyond stock)', report.invariants.oversell, c.oversell],
      ['negative stock', negativeStock, c.negativeStock],
      ['stock conservation mismatch', conservationMismatch, c.stockConservationMismatch],
      ['lost outbox events', lostOutboxEvents, c.lostOutboxEvents],
      ['duplicate order ids', duplicateOrderIds, c.duplicateOrderIds],
      ['audit chain broken', auditChainBroken, c.auditChainBroken],
      ['audit count mismatch', auditCountMismatch, 0],
      ['server errors (5xx)', counts.serverErrors, c.serverErrors],
    ].map(([name, value, limit]) => ({ name, value, limit, pass: Number(value) <= Number(limit) }));
    checks.push({ name: 'achieved rate >= target * ratio', value: report.achievedRatePerSec, limit: RATE * p.minAchievedRatio, pass: achievedRate >= RATE * p.minAchievedRatio } as any);
    checks.push({ name: 'checkout p95 ms', value: report.latencyMs.checkout.p95, limit: p.checkoutP95Ms, pass: report.latencyMs.checkout.p95 <= p.checkoutP95Ms } as any);
    checks.push({ name: 'scan p95 ms', value: report.latencyMs.scan.p95, limit: p.scanP95Ms, pass: report.latencyMs.scan.p95 <= p.scanP95Ms } as any);
    checks.push({ name: 'server error rate %', value: report.serverErrorRatePct, limit: p.maxServerErrorRatePct, pass: serverErrorRatePct <= p.maxServerErrorRatePct } as any);

    const allPass = checks.every((c2) => c2.pass);
    const out = { ...report, checks, verdict: allPass ? 'PASS' : 'FAIL' };
    const file = join(import.meta.dirname, 'results', `run-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
    console.log(`result file: ${file}`);
    process.exitCode = allPass ? 0 : 1;
    void totalLinesCreated;
  } finally {
    server.kill('SIGTERM');
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(2);
  });
