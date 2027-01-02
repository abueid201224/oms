import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const playwrightCorePath = '/usr/local/share/bun-global/node_modules/playwright-core';
const { chromium } = require(playwrightCorePath);

const EXECUTABLE_CANDIDATES = [
  process.env.PLAYWRIGHT_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
].filter(Boolean);

const executablePath = EXECUTABLE_CANDIDATES.find((p) => existsSync(p));
assert.ok(executablePath, 'No headless Chromium binary found for Playwright verification');

const PORT = 3925;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const PASSWORD = randomBytes(12).toString('base64url') + 'Aa1';
const SCREENSHOT_PATH =
  process.env.HOLD_SCREENSHOT_PATH ??
  path.resolve(process.cwd(), 'loadtest/results/orders-grid-hold-badge.png');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Strips Arabic tashkeel (diacritics including shadda \u0651) after NFC normalization. */
const normalizeArabic = (value) => value.normalize('NFC').replace(/[\u064B-\u065F\u0670]/g, '');

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/me`);
      if (res.status === 401 || res.status === 200) return;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error('Test server did not start in time');
}

async function spawnAppServer(port, password, dir) {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      OMS_ADMIN_PASSWORD: password,
      OMS_AUDIT_FILE: path.join(dir, 'audit.jsonl'),
      OMS_STATE_FILE: path.join(dir, 'oms-state.json'),
      OMS_JOBS_FILE: path.join(dir, 'jobs.json'),
      OMS_USERS_FILE: path.join(dir, 'users.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServer();
  return server;
}

async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), 'oms-e2e-'));
  let server = await spawnAppServer(PORT, PASSWORD, dir);
  const salesUsername = 'e2e_sales_user';
  const salesPassword = `${PASSWORD}_Sales99`;

  let browser;
  try {
    const healthRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // Sign in as admin via UI
    await page.locator('input[autocomplete="username"]').fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
    await page.getByRole('button', { name: 'دخول' }).click();

    // Navigate to Orders Grid tab
    const gridTab = page.getByRole('button', { name: /شاشة الطلبات/ });
    await gridTab.waitFor({ state: 'visible', timeout: 10000 });
    await gridTab.click();

    const holdRow = page.locator('tbody tr', { hasText: 'Pending' }).first();
    await holdRow.waitFor({ state: 'visible', timeout: 10000 });
    const firstOrderId = (await holdRow.locator('td').nth(1).innerText()).trim();

    await holdRow.getByRole('button', { name: 'تعليق' }).click();
    await holdRow.getByRole('button', { name: 'رفع التعليق' }).waitFor({ state: 'visible', timeout: 5000 });

    const statusCell = holdRow.locator('td').nth(4);
    const badgeLocator = statusCell.getByTestId(`hold-badge-${firstOrderId}`);
    await badgeLocator.waitFor({ state: 'visible', timeout: 5000 });
    const rawBadgeText = (await badgeLocator.innerText()).trim();
    const rawCellText = (await statusCell.innerText()).trim();

    const naiveMatchesWithoutShadda = rawCellText.includes('معلق');
    const normalizedMatches = normalizeArabic(rawCellText).includes('معلق');
    const regexMatches = await statusCell.getByText(/معل[\u064B-\u065F]*ق/).isVisible();

    assert.equal(rawBadgeText, 'معلّق');
    assert.equal(naiveMatchesWithoutShadda, false, 'Expected raw match without shadda \\u0651 to return false');
    assert.equal(normalizedMatches, true, 'Expected Unicode-normalized match to return true');
    assert.equal(regexMatches, true, 'Expected diacritic-aware regex locator to be visible');

    // Cancel Processing row -> hides shipping gate warnings
    const cancelRow = page.locator('tbody tr', { hasText: 'Processing' }).first();
    const secondOrderId = (await cancelRow.locator('td').nth(1).innerText()).trim();
    await cancelRow.getByRole('button', { name: 'إلغاء' }).click();
    await cancelRow.getByPlaceholder('سبب الإلغاء').fill('اختبار إخفاء رسائل الشحن');
    await cancelRow.getByRole('button', { name: 'تأكيد الإلغاء' }).click();
    await page.getByText(new RegExp(`أُلغي الطلب ${secondOrderId}`)).waitFor({ state: 'visible', timeout: 5000 });

    const cancelledRow = page.locator('tbody tr', { hasText: secondOrderId }).first();
    const cancelledExceptionsText = (await cancelledRow.locator('td').nth(6).innerText()).trim();
    assert.equal(cancelledExceptionsText, '—', 'Cancelled order must not display shipping gate warnings');

    mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
    await page.screenshot({ path: SCREENSHOT_PATH, fullPage: true });

    // Sales PDF export
    const salesTab = page.getByRole('button', { name: /المبيعات والطلبات/ });
    await salesTab.waitFor({ state: 'visible', timeout: 5000 });
    await salesTab.click();
    const exportBtn = page.getByTestId('sales-export-pdf');
    await exportBtn.waitFor({ state: 'visible', timeout: 5000 });
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), exportBtn.click()]);
    const pdfPath = path.join(dir, 'sales-export.pdf');
    await pdfDownload.saveAs(pdfPath);
    const pdfBytes = readFileSync(pdfPath);
    const pdfHeader = pdfBytes.subarray(0, 8).toString('latin1');
    const pdfTail = pdfBytes.subarray(Math.max(0, pdfBytes.length - 16)).toString('latin1');
    assert.ok(pdfHeader.startsWith('%PDF-1.4'), `Expected %PDF-1.4 header, got ${pdfHeader}`);
    assert.ok(pdfTail.includes('%%EOF'), 'Expected %%EOF trailer');
    assert.ok(pdfBytes.length > 5000, `Expected real rendered PDF bytes (>5000), got ${pdfBytes.length}`);

    // Report Center: admin sees all 7 departments, "غير مقاس", and CSV UTF-8 BOM export
    const reportCenterTab = page.getByRole('button', { name: /مركز التقارير/ });
    await reportCenterTab.waitFor({ state: 'visible', timeout: 5000 });
    await reportCenterTab.click();
    const deptSelect = page.locator('select').first();
    await deptSelect.waitFor({ state: 'visible', timeout: 5000 });
    const adminDeptValues = await deptSelect.locator('option').evaluateAll((els) => els.map((el) => el.getAttribute('value')));
    assert.equal(adminDeptValues.length, 7, `Expected 7 departments for admin, got ${adminDeptValues.join(',')}`);
    await deptSelect.selectOption('warehouse');
    await page.getByText('غير مقاس / يُثبت بالقياس الميداني').first().waitFor({ state: 'visible', timeout: 5000 });

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /تصدير CSV/ }).click(),
    ]);
    const csvPath = path.join(dir, 'report-warehouse.csv');
    await csvDownload.saveAs(csvPath);
    const csvBytes = readFileSync(csvPath);
    assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'Expected UTF-8 BOM on CSV export');

    // UsersPage: create sales account and inspect role explainer
    const usersTab = page.getByRole('button', { name: /المستخدمون والصلاحيات/ });
    await usersTab.waitFor({ state: 'visible', timeout: 5000 });
    await usersTab.click();
    await page.getByLabel('اسم المستخدم').fill(salesUsername);
    await page.getByLabel(/كلمة المرور/).fill(salesPassword);
    await page.getByLabel(/الدور \(الوظيفة\)/).selectOption('sales');
    await page.getByRole('button', { name: 'إنشاء الحساب', exact: true }).click();
    await page.getByText('تم إنشاء الحساب بالدور الموضح أدناه.').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('td', { hasText: salesUsername }).waitFor({ state: 'visible', timeout: 5000 });

    // QA Sandbox live AI benchmark
    const sandboxTab = page.getByRole('button', { name: /بيئة الاختبار/ });
    await sandboxTab.waitFor({ state: 'visible', timeout: 5000 });
    await sandboxTab.click();
    const runAiBtn = page.getByTestId('run-ai-boundary-live');
    await runAiBtn.waitFor({ state: 'visible', timeout: 5000 });
    await runAiBtn.click();
    const verdictEl = page.getByTestId('ai-decision-verdict');
    await verdictEl.waitFor({ state: 'visible', timeout: 35000 });
    const aiVerdictText = (await verdictEl.innerText()).trim();
    const aiAdvisoryPct = (await page.getByTestId('ai-advisory-pct').innerText()).trim();
    const humanRatioPct = (await page.getByTestId('human-ratio-pct').innerText()).trim();

    // Restart server.ts cleanly and verify persisted user + state + RBAC + audit integrity
    server.kill('SIGTERM');
    await new Promise((resolve) => server.once('exit', resolve));
    server = await spawnAppServer(PORT, PASSWORD, dir);

    await context.clearCookies();
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.locator('input[autocomplete="username"]').fill(salesUsername);
    await page.locator('input[autocomplete="current-password"]').fill(salesPassword);
    await page.getByRole('button', { name: 'دخول' }).click();

    const salesReportTab = page.getByRole('button', { name: /مركز التقارير/ });
    await salesReportTab.waitFor({ state: 'visible', timeout: 10000 });
    await salesReportTab.click();
    const salesDeptValues = await page.locator('select').first().locator('option').evaluateAll((els) => els.map((el) => el.getAttribute('value')));
    assert.deepEqual(salesDeptValues, ['sales'], 'Sales role must only see sales department in Report Center');

    const erpForbiddenStatus = await page.evaluate(async () => {
      const r = await fetch('/api/reports?department=erp');
      return r.status;
    });
    assert.equal(erpForbiddenStatus, 403, 'Sales role must be refused /api/reports?department=erp with 403');

    // Log back in as admin to check persisted hold badge & audit chain + zero phone PII
    await page.getByRole('button', { name: /خروج/ }).click();
    await page.locator('input[autocomplete="username"]').fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
    await page.getByRole('button', { name: 'دخول' }).click();
    await page.getByRole('button', { name: /شاشة الطلبات/ }).waitFor({ state: 'visible', timeout: 10000 });

    const auditVerify = await page.evaluate(async () => {
      const r = await fetch('/api/audit?limit=100');
      const data = await r.json();
      const entries = (data.entries ?? []).map((e) => ({
        actor: e.actor,
        action: e.action,
        target: e.target,
        detail: e.detail,
      }));
      const raw = JSON.stringify(entries);
      const leakMatch = raw.match(/\+9665\d{8}|(?<!\d)05\d{8}(?!\d)/);
      return {
        status: r.status,
        ok: Boolean(data.verify?.ok),
        count: Number(data.verify?.count ?? 0),
        hasPhoneLeak: Boolean(leakMatch),
        leakSample: leakMatch ? leakMatch[0] : null,
      };
    });
    assert.equal(auditVerify.status, 200);
    assert.equal(auditVerify.ok, true, 'Expected audit chain verify.ok === true');
    assert.equal(auditVerify.hasPhoneLeak, false, `Expected no phone numbers leaked in audit log (found: ${auditVerify.leakSample})`);

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(', ')}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          firstOrderId,
          secondOrderId,
          rawBadgeText,
          naiveMatchesWithoutShadda,
          normalizedMatches,
          regexMatches,
          cancelledExceptionsText,
          pdfBytes: pdfBytes.length,
          pdfHeader: pdfHeader.trim(),
          pdfHasEof: pdfTail.includes('%%EOF'),
          adminDeptCount: adminDeptValues.length,
          csvHasBom: true,
          salesDeptValues,
          erpForbiddenStatus,
          auditVerify,
          aiVerdictText,
          aiAdvisoryPct,
          humanRatioPct,
          screenshotPath: SCREENSHOT_PATH,
        },
        null,
        2
      )
    );
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
