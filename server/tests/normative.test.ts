import type { ProductBundle } from '../../src/types/catalog';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { createHandler } from '../app';
import { JobQueue } from '../jobs';
import { OmsStore } from '../store';
import { ErpAdapterConfig } from '../integrations/erpAdapter';
import { MyFatoorahConfig } from '../integrations/myfatoorahAdapter';
import { buildPdfFromJpegPages } from '../../src/utils/exportPdf';
import { createInitialBundles, generate1000Skus } from '../../src/data/catalogSeeder';
import { runAiBoundaryBenchmark } from '../ai/boundaryBenchmark';
import type { SimpleSku } from '../../src/types/catalog';

const PW = 'correct-horse-battery';
const PROCESS = { userProcess: 'ops-desk', fromApp: 'web' };

interface TestHarness {
  base: string;
  store: OmsStore;
  audit: AuditLog;
  cookies: Record<string, string>;
  close: () => Promise<void>;
}

async function createHttpHarness(opts?: {
  skus?: SimpleSku[];
  persistDir?: string;
  erpAdapterConfig?: ErpAdapterConfig;
  myfatoorahConfig?: MyFatoorahConfig;
}): Promise<TestHarness> {
  const auth = new AuthService({ maxFailures: 5, lockoutMs: 60_000 });
  auth.addUser('admin', PW, 'admin');
  auth.addUser('ops', PW, 'operator');
  auth.addUser('sup', PW, 'warehouse_supervisor');
  auth.addUser('sales', PW, 'sales');
  auth.addUser('mgr', PW, 'warehouse_manager');
  const audit = new AuditLog(opts?.persistDir ? join(opts.persistDir, 'audit.jsonl') : undefined);
  const skus = opts?.skus ?? generate1000Skus();
  const store = new OmsStore({
    skus,
    orders: [],
    outbox: [],
    persistFile: opts?.persistDir ? join(opts.persistDir, 'store.json') : undefined,
  });
  const { handle } = createHandler({
    store,
    auth,
    audit,
    jobsFile: opts?.persistDir ? join(opts.persistDir, 'jobs.json') : undefined,
    erpAdapterConfig: opts?.erpAdapterConfig,
    myfatoorahConfig: opts?.myfatoorahConfig,
  });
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

async function login(h: TestHarness, username: string): Promise<void> {
  const res = await fetch(h.base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'oms' },
    body: JSON.stringify({ username, password: PW }),
  });
  assert.equal(res.status, 200);
  h.cookies[username] = res.headers.get('set-cookie')!.split(';')[0];
}

async function call(
  h: TestHarness,
  as: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Cookie: h.cookies[as],
  };
  if (method !== 'GET') headers['X-Requested-With'] = 'oms';
  const res = await fetch(h.base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

function readReqBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

test('allocatedSource: multi-warehouse split tracks picks and restores exact source warehouses on cancel & reassign', () => {
  const skus = generate1000Skus();
  // Force SKU[0] to have RUH=1, JED=2, DMM=5 so ordering 3 from الرياض splits across RUH(1) + JED(2)
  skus[0] = { ...skus[0], stock: { RUH: 1, JED: 2, DMM: 5 } };
  const store = new OmsStore({ skus, orders: [], outbox: [] });

  const placed = store.placeOrder({
    customerName: 'عميل توزيع',
    phone: '0551112233',
    city: 'الرياض',
    paymentMethod: 'مدى',
    cart: [{ sku: skus[0].sku, qty: 3 }],
  });
  assert.equal(placed.ok, true);
  if (!placed.ok) return;

  const line = placed.value.items[0];
  assert.deepEqual(line.allocations, [
    { warehouse: 'RUH', qty: 1, pickedQty: 0 },
    { warehouse: 'JED', qty: 2, pickedQty: 0 },
  ]);
  assert.equal(store.skus[0].stock.RUH, 0);
  assert.equal(store.skus[0].stock.JED, 0);
  assert.equal(store.skus[0].stock.DMM, 5);

  // Scan 1 unit (consumes the RUH allocated unit)
  const scanRes = store.scan(placed.value.id, skus[0].barcode);
  assert.equal(scanRes.ok, true);
  if (!scanRes.ok) return;
  assert.equal(scanRes.value.order.items[0].allocations?.[0].pickedQty, 1);
  assert.equal(scanRes.value.order.items[0].allocations?.[1].pickedQty, 0);

  // Reassigning after pick starts must be rejected
  const blockedReassign = store.reassignWarehouse(placed.value.id, 'DMM');
  assert.equal(blockedReassign.ok, false);
  if (!blockedReassign.ok) assert.equal(blockedReassign.code, 'already_picked');

  // Cancelling restores only the 2 unpicked JED units back to JED, leaving RUH at 0 (1 picked stays out)
  const cancelled = store.cancel(placed.value.id, 'اختبار إرجاع المصادر', 'sup', PROCESS);
  assert.equal(cancelled.ok, true);
  assert.equal(store.skus[0].stock.RUH, 0);
  assert.equal(store.skus[0].stock.JED, 2);
  assert.equal(store.skus[0].stock.DMM, 5);

  // Place a fresh split order and reassign all unpicked stock cleanly to DMM
  skus[1] = { ...skus[1], stock: { RUH: 1, JED: 2, DMM: 4 } };
  const store2 = new OmsStore({ skus, orders: [], outbox: [] });
  const order2 = store2.placeOrder({
    customerName: 'عميل تحويل',
    phone: '0552223344',
    city: 'الرياض',
    paymentMethod: 'مدى',
    cart: [{ sku: skus[1].sku, qty: 3 }],
  });
  assert.equal(order2.ok, true);
  if (!order2.ok) return;

  const moved = store2.reassignWarehouse(order2.value.id, 'DMM');
  assert.equal(moved.ok, true);
  if (!moved.ok) return;
  assert.deepEqual(moved.value.order.items[0].allocations, [{ warehouse: 'DMM', qty: 3, pickedQty: 0 }]);
  assert.equal(store2.skus[1].stock.RUH, 1);
  assert.equal(store2.skus[1].stock.JED, 2);
  assert.equal(store2.skus[1].stock.DMM, 1);
});

test('bundles: ordering a bundle expands components, deducts inventory, and blocks overselling', () => {
  const skus = generate1000Skus();
  // Fixture bundle: the seeder defines no bundles yet, so the test declares its own.
  const targetBundle: ProductBundle = {
    id: 'BDL-TEST-1',
    bundleSku: 'BDL-TEST-1',
    nameAr: 'حزمة اختبار',
    description: 'fixture',
    components: [
      { sku: skus[0].sku, qty: 1 },
      { sku: skus[1].sku, qty: 1 },
    ],
    bundlePriceSar: 100,
    active: true,
  };
  const bundles: ProductBundle[] = [targetBundle];
  const compA = targetBundle.components[0].sku;
  const compB = targetBundle.components[1].sku;

  // Give exact minimal stock for 1 bundle on compB
  for (let i = 0; i < skus.length; i += 1) {
    if (skus[i].sku === compA) skus[i] = { ...skus[i], stock: { RUH: 5, JED: 0, DMM: 0 } };
    if (skus[i].sku === compB) skus[i] = { ...skus[i], stock: { RUH: 1, JED: 0, DMM: 0 } };
  }

  const store = new OmsStore({ skus, orders: [], outbox: [], bundles });

  // Ordering 2 bundles must fail oversell without touching compA stock
  const oversold = store.placeOrder({
    customerName: 'عميل حزمة',
    phone: '0559988776',
    city: 'الرياض',
    paymentMethod: 'مدى',
    cart: [{ sku: targetBundle.bundleSku, qty: 2 }],
  });
  assert.equal(oversold.ok, false);
  if (!oversold.ok) assert.equal(oversold.code, 'oversell');
  assert.equal(store.skus.find((s) => s.sku === compA)!.stock.RUH, 5);

  // Ordering 1 bundle succeeds with discounted bundlePriceSar
  const okOrder = store.placeOrder({
    customerName: 'عميل حزمة',
    phone: '0559988776',
    city: 'الرياض',
    paymentMethod: 'مدى',
    cart: [{ sku: targetBundle.bundleSku, qty: 1 }],
  });
  assert.equal(okOrder.ok, true);
  if (!okOrder.ok) return;
  assert.equal(okOrder.value.totalSar, targetBundle.bundlePriceSar);
  assert.equal(okOrder.value.items.length, targetBundle.components.length);
  assert.ok(okOrder.value.items.every((it) => it.bundleId === targetBundle.id));
  assert.equal(store.skus.find((s) => s.sku === compA)!.stock.RUH, 4);
  assert.equal(store.skus.find((s) => s.sku === compB)!.stock.RUH, 0);
});

test('credit limit & spent: enforces customer creditLimitSar, rejects overflow cleanly, refunds on shortage & cancel', () => {
  const skus = generate1000Skus();
  skus[0] = { ...skus[0], priceSar: 200, stock: { RUH: 10, JED: 5, DMM: 5 } };
  const store = new OmsStore({
    skus,
    orders: [],
    outbox: [],
    customers: [
      {
        id: 'CUST-CRD-1',
        name: 'عميل آجل',
        phone: '0507778899',
        city: 'الرياض',
        segment: 'VIP',
        totalSpentSar: 0,
        ordersCount: 0,
        creditLimitSar: 500,
        creditSpentSar: 0,
        lastOrderAt: '2026-12-30',
      },
    ],
  });

  // Order 2 units = 400 SAR <= 500 SAR limit -> succeeds
  const first = store.placeOrder({
    customerName: 'عميل آجل',
    phone: '0507778899',
    city: 'الرياض',
    paymentMethod: 'رصيد آجل',
    cart: [{ sku: skus[0].sku, qty: 2 }],
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.value.paymentStatus, 'Paid');
  assert.equal(first.value.creditChargedSar, 400);
  assert.equal(store.customers[0].creditSpentSar, 400);

  // Order another 1 unit = 200 SAR -> exceeds remaining 100 SAR credit -> refused & stock untouched
  const stockBeforeOverflow = store.skus[0].stock.RUH;
  const overflow = store.placeOrder({
    customerName: 'عميل آجل',
    phone: '0507778899',
    city: 'الرياض',
    paymentMethod: 'رصيد آجل',
    cart: [{ sku: skus[0].sku, qty: 1 }],
  });
  assert.equal(overflow.ok, false);
  if (!overflow.ok) assert.equal(overflow.code, 'credit_limit_exceeded');
  assert.equal(store.skus[0].stock.RUH, stockBeforeOverflow);

  // Shortage of 1 unit refunds 200 SAR proportionally
  const shortRes = store.approveShortage(first.value.id, skus[0].sku, 1, 'damaged', 'sup');
  assert.equal(shortRes.ok, true);
  assert.equal(store.customers[0].creditSpentSar, 200);

  // Cancelling refunds remaining 200 SAR creditSpentSar back to 0
  const cancelRes = store.cancel(first.value.id, 'إلغاء آجل', 'sup', PROCESS);
  assert.equal(cancelRes.ok, true);
  if (!cancelRes.ok) return;
  assert.equal(cancelRes.value.paymentStatus, 'Refunded');
  assert.equal(store.customers[0].creditSpentSar, 0);
});

test('persistence & restart recovery: OmsStore and JobQueue survive process restart without losing orders or duplicating jobs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oms-persist-test-'));
  try {
    const storeFile = join(dir, 'store.json');
    const jobsFile = join(dir, 'jobs.json');

    const skus = generate1000Skus();
    const initialRuh = skus[2].stock.RUH;
    const storeA = new OmsStore({ skus, orders: [], outbox: [], persistFile: storeFile });
    const placed = storeA.placeOrder({
      customerName: 'عميل استمرارية',
      phone: '0544445555',
      city: 'الرياض',
      paymentMethod: 'مدى',
      cart: [{ sku: skus[2].sku, qty: 1 }],
    });
    assert.equal(placed.ok, true);
    if (!placed.ok) return;
    storeA.setErpConfig({ erpSystem: 'SAP S/4HANA', erpOffline: true });

    const queueA = new JobQueue(
      (job, oid) => storeA.shipOne(oid, job.carrier ?? '', PROCESS),
      () => {},
      1,
      jobsFile
    );
    const submitted = queueA.submit({
      kind: 'shipping',
      actor: 'ops',
      role: 'operator',
      userProcess: 'ops-desk',
      carrier: 'SMSA',
      idempotencyKey: 'persist-job-1',
      orderIds: [placed.value.id],
    });
    for (let i = 0; i < 100; i += 1) {
      if (queueA.get(submitted.job.id)?.status === 'done') break;
      await new Promise((r) => setTimeout(r, 10));
    }

    // Reconstruct brand-new instances from disk
    const storeB = new OmsStore({ skus: [], orders: [], outbox: [], persistFile: storeFile });
    assert.equal(storeB.orders.length, 1);
    assert.equal(storeB.orders[0].id, placed.value.id);
    assert.equal(storeB.skus[2].stock.RUH, initialRuh - 1);
    assert.equal(storeB.erpSystem, 'SAP S/4HANA');
    assert.equal(storeB.erpOffline, true);
    assert.equal(storeB.outbox.length, 1);

    const queueB = new JobQueue(
      (job, oid) => storeB.shipOne(oid, job.carrier ?? '', PROCESS),
      () => {},
      1,
      jobsFile
    );
    const recovered = queueB.get(submitted.job.id);
    assert.ok(recovered);
    assert.equal(recovered?.status, 'done');
    assert.equal(recovered?.processed, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ERP live HTTP & MyFatoorah webhook HMAC: verifies Idempotency-Key retries, auth headers, and signature guard', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oms-int-test-'));
  let erpCalls = 0;
  const erpIdempotencyKeys: string[] = [];
  const erpServer = createServer(async (req, res) => {
    erpCalls += 1;
    await readReqBody(req);
    erpIdempotencyKeys.push(String(req.headers['idempotency-key'] ?? ''));
    if (erpCalls === 1) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });

  let mfAuthHeader = '';
  const mfServer = createServer(async (req, res) => {
    await readReqBody(req);
    mfAuthHeader = String(req.headers.authorization ?? '');
    if (req.url === '/v2/SendPayment') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          IsSuccess: true,
          Data: { InvoiceId: 'MF-LIVE-9901', InvoiceURL: 'https://demo.myfatoorah.test/pay/9901' },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((r) => erpServer.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => mfServer.listen(0, '127.0.0.1', () => r()));
  const erpPort = (erpServer.address() as AddressInfo).port;
  const mfPort = (mfServer.address() as AddressInfo).port;

  const webhookSecret = 'wh-secret-top-32-bytes-key-001';
  const h = await createHttpHarness({
    persistDir: dir,
    erpAdapterConfig: { webhookUrl: `http://127.0.0.1:${erpPort}/erp-hook`, apiKey: 'erp-tok' },
    myfatoorahConfig: {
      apiBase: `http://127.0.0.1:${mfPort}`,
      apiKey: 'mf-tok-123',
      webhookSecret,
    },
  });

  try {
    await login(h, 'sales');
    await login(h, 'ops');
    await login(h, 'mgr');

    // Configure ERP offline so placed order emits Failed outbox event
    assert.equal((await call(h, 'ops', 'POST', '/api/erp/config', { erpOffline: true })).status, 403);
    assert.equal(
      (await call(h, 'mgr', 'POST', '/api/erp/config', { erpSystem: 'Odoo 17', erpOffline: true })).status,
      200
    );

    const created = await call(h, 'sales', 'POST', '/api/orders', {
      customerName: 'عميل تكامل',
      phone: '0556667788',
      city: 'الرياض',
      paymentMethod: 'مدى',
      cart: [{ sku: h.store.skus[5].sku, qty: 1 }],
    });
    assert.equal(created.status, 201);
    const orderId = created.json.order.id as string;
    assert.equal(h.store.outbox[0].status, 'Failed');

    // Re-enable ERP online and trigger async HTTP retry twice: 503 then 200
    await call(h, 'mgr', 'POST', '/api/erp/config', { erpOffline: false });
    const retry1 = await call(h, 'mgr', 'POST', '/api/erp/retry');
    assert.equal(retry1.status, 200);
    assert.equal(retry1.json.mode, 'live_http');
    assert.equal(retry1.json.recoveredCount, 0);
    assert.equal(retry1.json.stillFailed, 1);

    const retry2 = await call(h, 'mgr', 'POST', '/api/erp/retry');
    assert.equal(retry2.status, 200);
    assert.equal(retry2.json.recoveredCount, 1);
    assert.equal(retry2.json.stillFailed, 0);
    assert.equal(erpIdempotencyKeys.length, 2);
    assert.equal(erpIdempotencyKeys[0], h.store.outbox[0].idempotencyKey);

    // Initiate MyFatoorah payment
    assert.equal((await call(h, 'ops', 'POST', '/api/payments/initiate', { orderId })).status, 403);
    const initPay = await call(h, 'sales', 'POST', '/api/payments/initiate', { orderId, idempotencyKey: 'init-1' });
    assert.equal(initPay.status, 200);
    assert.equal(initPay.json.payment.mode, 'live_http');
    assert.equal(initPay.json.payment.invoiceId, 'MF-LIVE-9901');
    assert.equal(mfAuthHeader, 'Bearer mf-tok-123');

    // Signed MyFatoorah webhook: reject forged signature, accept valid HMAC-SHA256
    const whBody = JSON.stringify({ invoiceId: 'MF-LIVE-9901', orderId, paymentStatus: 'Paid' });
    const badWh = await fetch(h.base + '/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-myfatoorah-signature': 'deadbeef' },
      body: whBody,
    });
    assert.equal(badWh.status, 401);

    const validSig = createHmac('sha256', webhookSecret).update(whBody, 'utf8').digest('base64');
    const goodWh = await fetch(h.base + '/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-myfatoorah-signature': validSig },
      body: whBody,
    });
    assert.equal(goodWh.status, 200);
    assert.equal(h.store.orders.find((o) => o.id === orderId)?.paymentStatus, 'Paid');
    assert.equal(h.audit.verify().ok, true);
  } finally {
    await h.close();
    await new Promise<void>((r) => erpServer.close(() => r()));
    await new Promise<void>((r) => mfServer.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PDF binary builder: produces valid multi-page PDF 1.4 with xref offsets and EOF marker', () => {
  const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const bytes = buildPdfFromJpegPages([
    { widthPt: 595.28, heightPt: 841.89, widthPx: 1240, heightPx: 1754, jpegBytes: dummyJpeg },
    { widthPt: 595.28, heightPt: 841.89, widthPx: 1240, heightPx: 1754, jpegBytes: dummyJpeg },
  ]);
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'), 'PDF must begin with %PDF-1.4');
  assert.ok(text.includes('/Type /Pages /Kids [ 3 0 R 6 0 R ] /Count 2'), 'Pages object must declare Count 2');
  assert.ok(text.includes('/Subtype /Image'), 'Must contain JPEG image XObject');
  assert.ok(text.includes('\nxref\n0 9\n'), 'Must compute xref for 8 objects + free entry 0');
  assert.ok(text.includes('startxref\n'), 'Must include startxref offset');
  assert.ok(text.trimEnd().endsWith('%%EOF'), 'PDF must terminate with %%EOF');
});

test('AI boundary benchmark: 12 deterministic OMS guardrails pass, missing Gemini key is never masked, endpoint is admin-only', async () => {
  const detReport = await runAiBoundaryBenchmark({ runLiveGemini: false });
  assert.equal(detReport.deterministicSummary.totalCases, 12);
  assert.equal(detReport.deterministicSummary.passedCases, 12);
  assert.equal(detReport.decision.status, 'deterministic_only');
  assert.equal(detReport.decision.aiAutonomousExecutionCorePct, 0);
  assert.equal(detReport.decision.aiBoundedAdvisoryMeasuredPct, null);

  const noKeyReport = await runAiBoundaryBenchmark({ runLiveGemini: true, apiKeyOverride: '' });
  assert.equal(noKeyReport.liveGeminiSummary?.status, 'unavailable');
  assert.equal(noKeyReport.liveGeminiSummary?.evaluatedCases, 0);

  const h = await createHttpHarness();
  try {
    await login(h, 'admin');
    await login(h, 'mgr');
    await login(h, 'sales');

    assert.equal(
      (await call(h, 'sales', 'POST', '/api/qa/ai-boundary-benchmark', { runLiveGemini: false })).status,
      403
    );
    assert.equal(
      (await call(h, 'mgr', 'POST', '/api/qa/ai-boundary-benchmark', { runLiveGemini: false })).status,
      403
    );

    const adminRes = await call(h, 'admin', 'POST', '/api/qa/ai-boundary-benchmark', { runLiveGemini: false });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json.report.deterministicSummary.passedCases, 12);
    assert.ok(h.audit.rawEntries().some((e) => e.action === 'qa.ai_benchmark' && e.outcome === 'ok'));
    assert.equal(h.audit.verify().ok, true);
  } finally {
    await h.close();
  }
});

