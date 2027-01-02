import { IncomingMessage, ServerResponse } from 'node:http';
import { AuditLog } from './audit';
import { AuthService, User } from './auth';
import { can, isRole, Permission, Role } from './rbac';
import { OmsStore, SHORTAGE_REASONS } from './store';
import { JobKind, JobQueue, PersistedJobs, summarize } from './jobs';
import { CARRIERS } from './gates';
import { roleCatalog, roleProfile } from './roles';
import { DEPARTMENTS, DEPARTMENT_TITLES_AR, canViewDepartment, departmentsFor, type Department } from './reports/access';
import { parseFilters } from './reports/filters';
import { datasetFromState, type ReportDataset } from './reports/dataset';
import { buildDepartmentReport } from './reports/metrics';
import { reportToCsv } from './reports/csv';
import { ErpAdapterConfig } from './integrations/erpAdapter';
import { MyFatoorahConfig, verifyMyFatoorahSignature } from './integrations/myfatoorahAdapter';
import { AiProbeModel, runAiBoundaryBenchmark } from './ai/boundaryBenchmark';
import type { ErpSystem, OrderPaymentStatus, OrderStatus, WarehouseCode } from '../src/types/catalog';

/** Same as the order grid page size in the plan. */
const MAX_JOB_ORDERS = 300;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface AppDeps {
  store: OmsStore;
  auth: AuthService;
  audit: AuditLog;
  secureCookie?: boolean;
  trustProxy?: boolean;
  jobsFile?: string;
  /** Database mode: the saved job index and a hook that receives every change. */
  jobsPersist?: { initial: PersistedJobs; hook: (state: PersistedJobs) => void };
  /** Database mode: builds the report dataset from the database rows. */
  loadReportDataset?: () => Promise<ReportDataset>;
  erpAdapterConfig?: ErpAdapterConfig;
  myfatoorahConfig?: MyFatoorahConfig;
}

const MAX_BODY_BYTES = 64 * 1024;
const SESSION_COOKIE = 'oms_session';
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'oms';

export function createHandler(deps: AppDeps) {
  const { store, auth, audit } = deps;

  const jobs = new JobQueue(
    (job, orderId) => {
      const ctx = { userProcess: job.userProcess, fromApp: job.fromApp };
      return job.kind === 'shipping' ? store.shipOne(orderId, job.carrier ?? '', ctx) : store.printLabelOne(orderId, ctx);
    },
    (job) => {
      const s = summarize(job);
      audit.append({
        actor: job.actor,
        role: job.role,
        action: 'job.' + job.kind,
        target: job.id,
        outcome: 'ok',
        ip: 'job-runner',
        detail: { total: job.total, ok: s.ok, skipped: s.skipped, failed: s.failed, userProcess: job.userProcess, carrier: job.carrier ?? '' },
      });
    },
    25,
    deps.jobsPersist ? undefined : deps.jobsFile,
    deps.jobsPersist?.hook,
    deps.jobsPersist?.initial
  );

  const cookieFlags = (req: IncomingMessage): string[] => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    const isProxyHttps = Boolean(deps.trustProxy && forwardedProto === 'https');
    const isSecure = Boolean(deps.secureCookie || isProxyHttps);
    return [
      'Path=/',
      'HttpOnly',
      isProxyHttps ? 'SameSite=None' : 'SameSite=Strict',
      ...(isSecure ? ['Secure'] : []),
    ];
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  };

  const readRawBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          reject(Object.assign(new Error('payload_too_large'), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });

  const readBody = async (req: IncomingMessage): Promise<unknown> => {
    const raw = await readRawBody(req);
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('invalid_json'), { status: 400 });
    }
  };

  const cookieToken = (req: IncomingMessage): string | undefined => {
    const header = req.headers.cookie ?? '';
    for (const part of header.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === SESSION_COOKIE) return decodeURIComponent(rest.join('='));
    }
    return undefined;
  };

  const ipOf = (req: IncomingMessage) => req.socket.remoteAddress ?? 'unknown';

  /** Returns the user, or sends 401 and returns null. */
  const authenticate = (req: IncomingMessage, res: ServerResponse): User | null => {
    const user = auth.resolve(cookieToken(req));
    if (!user) {
      send(res, 401, { error: 'unauthenticated' });
      return null;
    }
    return user;
  };

  /** Checks a permission. A denial is audited and answered with 403. */
  const authorize = (
    user: User,
    perm: Permission,
    action: string,
    target: string,
    req: IncomingMessage,
    res: ServerResponse
  ): boolean => {
    if (can(user.role, perm)) return true;
    audit.append({
      actor: user.username,
      role: user.role,
      action,
      target,
      outcome: 'denied',
      ip: ipOf(req),
      detail: { required: perm },
    });
    send(res, 403, { error: 'forbidden', required: perm });
    return false;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (!path.startsWith('/api/')) return send(res, 404, { error: 'not_found' });

    const isSignedWebhookRequest =
      method === 'POST' &&
      path === '/api/payments/webhook' &&
      typeof req.headers['x-myfatoorah-signature'] === 'string' &&
      Boolean(deps.myfatoorahConfig?.webhookSecret);

    // Every state-changing request from browsers must carry a custom header. Browsers cannot add it cross-site without
    // a CORS preflight, which this server does not allow. Signed server-to-server payment webhooks use HMAC instead.
    if (method !== 'GET' && !isSignedWebhookRequest && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      return send(res, 403, { error: 'csrf_header_missing' });
    }

    try {
      // ---- health (no secrets, no state) ----
      if (method === 'GET' && path === '/api/health') {
        return send(res, 200, { ok: true });
      }

      // ---- auth ----
      if (method === 'POST' && path === '/api/auth/login') {
        const body = (await readBody(req)) as { username?: unknown; password?: unknown };
        if (typeof body.username !== 'string' || typeof body.password !== 'string') {
          return send(res, 400, { error: 'invalid_body' });
        }
        const username = body.username.trim();
        const result = auth.login(username, body.password);
        if (!result.ok) {
          audit.append({
            actor: username || 'unknown',
            role: 'none',
            action: 'auth.login',
            target: 'session',
            outcome: 'failed',
            ip: ipOf(req),
            detail: { reason: result.reason },
          });
          return send(res, result.reason === 'locked' ? 423 : 401, { error: result.reason });
        }
        audit.append({
          actor: result.user.username,
          role: result.user.role,
          action: 'auth.login',
          target: 'session',
          outcome: 'ok',
          ip: ipOf(req),
        });
        const cookie = [
          `${SESSION_COOKIE}=${encodeURIComponent(result.token)}`,
          ...cookieFlags(req),
          `Max-Age=${8 * 60 * 60}`,
        ].join('; ');
        res.setHeader('Set-Cookie', cookie);
        return send(res, 200, { user: result.user });
      }

      if (method === 'POST' && path === '/api/auth/logout') {
        const user = auth.resolve(cookieToken(req));
        auth.logout(cookieToken(req));
        if (user) {
          audit.append({ actor: user.username, role: user.role, action: 'auth.logout', target: 'session', outcome: 'ok', ip: ipOf(req) });
        }
        res.setHeader(
          'Set-Cookie',
          [`${SESSION_COOKIE}=`, ...cookieFlags(req), 'Max-Age=0'].join('; ')
        );
        return send(res, 200, { ok: true });
      }

      if (method === 'GET' && path === '/api/auth/me') {
        const user = authenticate(req, res);
        if (!user) return;
        const { passwordHash: _omit, ...publicUser } = user;
        return send(res, 200, { user: publicUser });
      }

      // ---- state ----
      if (method === 'GET' && path === '/api/state') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'orders:view', 'state.read', 'state', req, res)) return;
        return send(res, 200, {
          ...store.snapshot(),
          integrationStatus: {
            erpMode: deps.erpAdapterConfig?.webhookUrl ? 'live_http' : 'local_simulation',
            paymentMode:
              deps.myfatoorahConfig?.apiBase && deps.myfatoorahConfig?.apiKey
                ? 'live_http'
                : 'sandbox_gateway',
            persistenceActive: Boolean(deps.jobsFile || deps.jobsPersist),
          },
        });
      }

      // ---- orders ----
      if (method === 'GET' && path === '/api/orders') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'orders:view', 'orders.page', 'orders', req, res)) return;
        const offset = Math.max(0, Math.floor(Number(url.searchParams.get('offset') ?? 0)) || 0);
        const requested = Math.floor(Number(url.searchParams.get('limit') ?? MAX_JOB_ORDERS)) || MAX_JOB_ORDERS;
        const limit = Math.min(MAX_JOB_ORDERS, Math.max(1, requested));
        const page = store.ordersPage(offset, limit);
        return send(res, 200, { total: page.total, offset, limit, orders: page.orders });
      }

      if (method === 'POST' && path === '/api/erp/config') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'erp:config', 'erp.config', 'outbox', req, res)) return;
        const body = (await readBody(req)) as { erpSystem?: unknown; erpOffline?: unknown };
        const resCfg = store.setErpConfig({
          ...(body.erpSystem !== undefined ? { erpSystem: body.erpSystem as ErpSystem } : {}),
          ...(body.erpOffline !== undefined ? { erpOffline: Boolean(body.erpOffline) } : {}),
        });
        audit.append({
          actor: user.username,
          role: user.role,
          action: 'erp.config',
          target: 'outbox',
          outcome: resCfg.ok ? 'ok' : 'failed',
          ip: ipOf(req),
          detail: resCfg.ok ? resCfg.value : { code: resCfg.code },
        });
        if (!resCfg.ok) return send(res, 400, { error: resCfg.code, message: resCfg.message });
        return send(res, 200, resCfg.value);
      }

      if (method === 'POST' && path === '/api/erp/retry') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'erp:retry', 'erp.retry', 'outbox', req, res)) return;
        const result = await store.retryErpAsync(deps.erpAdapterConfig);
        audit.append({
          actor: user.username,
          role: user.role,
          action: 'erp.retry',
          target: 'outbox',
          outcome: 'ok',
          ip: ipOf(req),
          detail: { recovered: result.recoveredCount, stillFailed: result.stillFailed, mode: result.mode },
        });
        return send(res, 200, result);
      }

      if (method === 'POST' && path === '/api/payments/initiate') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'payments:manage', 'payment.initiate', 'payments', req, res)) return;
        const body = (await readBody(req)) as { orderId?: unknown; idempotencyKey?: unknown };
        const orderId = str(body.orderId).trim();
        if (!orderId) return send(res, 400, { error: 'invalid_body', message: 'رقم الطلب مطلوب.' });
        const idemKey = str(body.idempotencyKey).trim() || `pay_${orderId}`;
        const result = await store.initiateOrderPayment(orderId, idemKey, deps.myfatoorahConfig);
        audit.append({
          actor: user.username,
          role: user.role,
          action: 'payment.initiate',
          target: orderId,
          outcome: result.ok ? 'ok' : 'failed',
          ip: ipOf(req),
          detail: result.ok
            ? { invoiceId: result.value.invoiceId, mode: result.value.mode }
            : { code: result.code },
        });
        if (!result.ok) return send(res, 409, { error: result.code, message: result.message });
        return send(res, 200, { payment: result.value });
      }

      if (method === 'POST' && path === '/api/payments/webhook') {
        const rawBody = await readRawBody(req);
        let actor = 'webhook:myfatoorah';
        let role = 'system';
        if (isSignedWebhookRequest) {
          const sigHeader = str(req.headers['x-myfatoorah-signature']);
          if (!verifyMyFatoorahSignature(rawBody, sigHeader, deps.myfatoorahConfig?.webhookSecret)) {
            audit.append({
              actor,
              role,
              action: 'payment.webhook',
              target: 'payments',
              outcome: 'denied',
              ip: ipOf(req),
              detail: { reason: 'invalid_signature' },
            });
            return send(res, 401, { error: 'invalid_signature', message: 'توقيع بوابة الدفع غير صالح.' });
          }
        } else {
          const user = authenticate(req, res);
          if (!user) return;
          if (!authorize(user, 'payments:manage', 'payment.webhook', 'payments', req, res)) return;
          actor = user.username;
          role = user.role;
        }

        let body: { invoiceId?: unknown; orderId?: unknown; paymentStatus?: unknown };
        try {
          body = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          return send(res, 400, { error: 'invalid_json' });
        }
        const paymentStatus = str(body.paymentStatus).trim() as OrderPaymentStatus;
        const result = store.applyPaymentWebhook({
          invoiceId: str(body.invoiceId).trim() || undefined,
          orderId: str(body.orderId).trim() || undefined,
          paymentStatus,
        });
        audit.append({
          actor,
          role,
          action: 'payment.webhook',
          target: str(body.orderId).trim() || str(body.invoiceId).trim() || 'payments',
          outcome: result.ok ? 'ok' : 'failed',
          ip: ipOf(req),
          detail: result.ok ? { paymentStatus: result.value.order.paymentStatus ?? '' } : { code: result.code },
        });
        if (!result.ok) return send(res, 400, { error: result.code, message: result.message });
        return send(res, 200, result.value);
      }

      if (method === 'POST' && path === '/api/orders') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'orders:create', 'order.create', 'order', req, res)) return;
        const body = (await readBody(req)) as Record<string, unknown>;
        const result = store.placeOrder({
          customerName: String(body.customerName ?? ''),
          phone: String(body.phone ?? ''),
          city: String(body.city ?? ''),
          paymentMethod: body.paymentMethod as never,
          cart: Array.isArray(body.cart) ? (body.cart as never) : [],
        });
        if (!result.ok) {
          audit.append({
            actor: user.username, role: user.role, action: 'order.create', target: 'order',
            outcome: 'failed', ip: ipOf(req), detail: { code: result.code },
          });
          return send(res, 409, { error: result.code, message: result.message });
        }
        audit.append({
          actor: user.username, role: user.role, action: 'order.create', target: result.value.id,
          outcome: 'ok', ip: ipOf(req), detail: { lines: result.value.items.length, totalSar: result.value.totalSar },
        });
        return send(res, 201, { order: result.value });
      }

      const scanMatch = path.match(/^\/api\/orders\/([^/]+)\/scan$/);
      if (method === 'POST' && scanMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(scanMatch[1]);
        if (!authorize(user, 'pick:scan', 'pick.scan', orderId, req, res)) return;
        const body = (await readBody(req)) as { barcode?: unknown };
        const barcode = typeof body.barcode === 'string' ? body.barcode.trim() : '';
        const result = store.scan(orderId, barcode);
        audit.append({
          actor: user.username, role: user.role, action: 'pick.scan', target: orderId,
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req), detail: result.ok ? {} : { code: result.code },
        });
        if (!result.ok) return send(res, 409, { error: result.code, message: result.message });
        return send(res, 200, { message: result.value.message, order: result.value.order });
      }

      const shortMatch = path.match(/^\/api\/orders\/([^/]+)\/shortage$/);
      if (method === 'POST' && shortMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(shortMatch[1]);
        if (!authorize(user, 'shortage:approve', 'shortage.approve', orderId, req, res)) return;
        const body = (await readBody(req)) as { sku?: unknown; missingQty?: unknown; reason?: unknown };
        const result = store.approveShortage(
          orderId,
          String(body.sku ?? ''),
          Number(body.missingQty),
          String(body.reason ?? ''),
          user.username
        );
        if (!result.ok) {
          audit.append({
            actor: user.username, role: user.role, action: 'shortage.approve', target: orderId,
            outcome: 'failed', ip: ipOf(req), detail: { code: result.code },
          });
          return send(res, 409, { error: result.code, message: result.message });
        }
        audit.append({
          actor: user.username, role: user.role, action: 'shortage.approve', target: result.value.id,
          outcome: 'ok', ip: ipOf(req),
          detail: { orderId, sku: result.value.sku, missingQty: result.value.missingQty, reason: result.value.reason },
        });
        return send(res, 201, { shortage: result.value });
      }

      // ---- order status, packing, warehouse reassignment ----
      const statusMatch = path.match(/^\/api\/orders\/([^/]+)\/status$/);
      if (method === 'POST' && statusMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(statusMatch[1]);
        if (!authorize(user, 'orders:status', 'order.status', orderId, req, res)) return;
        const body = (await readBody(req)) as { status?: unknown };
        if (typeof body.status !== 'string') {
          return send(res, 400, { error: 'invalid_body', message: 'حالة الطلب مطلوبة.' });
        }
        const result = store.updateOrderStatus(orderId, body.status as OrderStatus);
        audit.append({
          actor: user.username, role: user.role, action: 'order.status', target: orderId,
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req),
          detail: result.ok
            ? { from: result.value.previousStatus, to: result.value.order.status }
            : { code: result.code },
        });
        if (!result.ok) {
          const httpStatus = result.code === 'invalid_status' ? 400 : 409;
          return send(res, httpStatus, { error: result.code, message: result.message });
        }
        return send(res, 200, { order: result.value.order });
      }

      const packMatch = path.match(/^\/api\/orders\/([^/]+)\/pack$/);
      if (method === 'POST' && packMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(packMatch[1]);
        if (!authorize(user, 'orders:pack', 'order.pack', orderId, req, res)) return;
        const result = store.completePacking(orderId);
        audit.append({
          actor: user.username, role: user.role, action: 'order.pack', target: orderId,
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req),
          detail: result.ok ? { status: result.value.status } : { code: result.code },
        });
        if (!result.ok) return send(res, 409, { error: result.code, message: result.message });
        return send(res, 200, { order: result.value });
      }

      const whMatch = path.match(/^\/api\/orders\/([^/]+)\/warehouse$/);
      if (method === 'POST' && whMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(whMatch[1]);
        if (!authorize(user, 'orders:warehouse', 'order.warehouse', orderId, req, res)) return;
        const body = (await readBody(req)) as { warehouse?: unknown };
        if (typeof body.warehouse !== 'string') {
          return send(res, 400, { error: 'invalid_body', message: 'رمز المستودع مطلوب.' });
        }
        const result = store.reassignWarehouse(orderId, body.warehouse as WarehouseCode);
        audit.append({
          actor: user.username, role: user.role, action: 'order.warehouse', target: orderId,
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req),
          detail: result.ok ? { warehouse: result.value.warehouse } : { code: result.code },
        });
        if (!result.ok) {
          const httpStatus = result.code === 'invalid_warehouse' ? 400 : 409;
          return send(res, httpStatus, { error: result.code, message: result.message });
        }
        return send(res, 200, { order: result.value.order });
      }

      if (method === 'POST' && path === '/api/catalog/bulk') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'catalog:edit', 'catalog.bulk', 'catalog', req, res)) return;
        const body = (await readBody(req)) as {
          skuIds?: unknown;
          newPriceSar?: unknown;
          addStock?: unknown;
          warehouse?: unknown;
        };
        const skuIds = Array.isArray(body.skuIds)
          ? Array.from(new Set(body.skuIds.filter((x): x is string => typeof x === 'string' && x.length > 0)))
          : [];
        const newPriceSar = body.newPriceSar === undefined ? undefined : Number(body.newPriceSar);
        const addStock = body.addStock === undefined ? undefined : Number(body.addStock);
        const warehouse = typeof body.warehouse === 'string' ? (body.warehouse as WarehouseCode) : undefined;
        const result = store.bulkUpdateSkus({ skuIds, newPriceSar, addStock, warehouse });
        audit.append({
          actor: user.username, role: user.role, action: 'catalog.bulk', target: 'catalog',
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req),
          detail: result.ok
            ? {
                count: result.value.updatedCount,
                ...(newPriceSar !== undefined ? { newPriceSar } : {}),
                ...(addStock !== undefined ? { addStock, warehouse: warehouse ?? '' } : {}),
              }
            : { code: result.code },
        });
        if (!result.ok) {
          const httpStatus =
            result.code === 'invalid_body' || result.code === 'invalid_price' || result.code === 'invalid_stock_patch'
              ? 400
              : 409;
          return send(res, httpStatus, { error: result.code, message: result.message });
        }
        return send(res, 200, { updatedCount: result.value.updatedCount });
      }

      // ---- order actions (cancel, hold, unhold) ----
      const actionMatch = path.match(/^\/api\/orders\/([^/]+)\/(cancel|hold|unhold)$/);
      if (method === 'POST' && actionMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        const orderId = decodeURIComponent(actionMatch[1]);
        const verb = actionMatch[2];
        const perm: Permission = verb === 'cancel' ? 'orders:cancel' : 'orders:hold';
        if (!authorize(user, perm, 'order.' + verb, orderId, req, res)) return;
        const body = (await readBody(req)) as { reason?: unknown; userProcess?: unknown; fromApp?: unknown };
        const ctx = { userProcess: str(body.userProcess).trim(), fromApp: str(body.fromApp).trim() };
        const result =
          verb === 'cancel'
            ? store.cancel(orderId, str(body.reason), user.username, ctx)
            : store.hold(orderId, ctx, verb === 'unhold');
        audit.append({
          actor: user.username, role: user.role, action: 'order.' + verb, target: orderId,
          outcome: result.ok ? 'ok' : 'failed', ip: ipOf(req),
          detail: result.ok ? { userProcess: ctx.userProcess, fromApp: ctx.fromApp } : { code: result.code },
        });
        if (!result.ok) return send(res, 409, { error: result.code, message: result.message });
        return send(res, 200, { order: result.value });
      }

      // ---- bulk jobs (shipping, labels) ----
      if (method === 'POST' && (path === '/api/jobs/shipping' || path === '/api/jobs/labels')) {
        const user = authenticate(req, res);
        if (!user) return;
        const kind: JobKind = path.endsWith('/shipping') ? 'shipping' : 'labels';
        const perm: Permission = kind === 'shipping' ? 'shipping:bulk' : 'labels:print';
        if (!authorize(user, perm, 'job.submit.' + kind, kind, req, res)) return;
        const body = (await readBody(req)) as {
          orderIds?: unknown; carrier?: unknown; userProcess?: unknown; fromApp?: unknown; idempotencyKey?: unknown;
        };
        const orderIds = Array.isArray(body.orderIds)
          ? Array.from(new Set(body.orderIds.filter((x): x is string => typeof x === 'string' && x.length > 0)))
          : [];
        const userProcess = str(body.userProcess).trim();
        const idempotencyKey = str(body.idempotencyKey).trim();
        const carrier = str(body.carrier).trim();
        if (orderIds.length < 1 || orderIds.length > MAX_JOB_ORDERS) {
          return send(res, 400, { error: 'invalid_body', message: 'عدد الطلبات يجب أن يكون بين 1 و' + MAX_JOB_ORDERS + '.' });
        }
        if (!userProcess || !idempotencyKey) {
          return send(res, 400, { error: 'invalid_body', message: 'مطلوب User Process ومفتاح تكرار (idempotencyKey).' });
        }
        if (kind === 'shipping' && !(CARRIERS as readonly string[]).includes(carrier)) {
          return send(res, 400, { error: 'invalid_carrier' });
        }
        const { job, created } = jobs.submit({
          kind,
          actor: user.username,
          role: user.role,
          userProcess,
          fromApp: str(body.fromApp).trim() || undefined,
          carrier: kind === 'shipping' ? carrier : undefined,
          idempotencyKey,
          orderIds,
        });
        if (created) {
          audit.append({
            actor: user.username, role: user.role, action: 'job.submit.' + kind, target: job.id,
            outcome: 'ok', ip: ipOf(req), detail: { total: job.total, userProcess },
          });
        }
        return send(res, created ? 202 : 200, { job, created });
      }

      const jobMatch = path.match(/^\/api\/jobs\/([^/]+)$/);
      if (method === 'GET' && jobMatch) {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'orders:view', 'job.read', jobMatch[1], req, res)) return;
        const job = jobs.get(decodeURIComponent(jobMatch[1]));
        if (!job) return send(res, 404, { error: 'not_found' });
        return send(res, 200, { job });
      }

      // ---- QA AI boundary benchmark ----
      if (method === 'POST' && path === '/api/qa/ai-boundary-benchmark') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'users:manage', 'qa.ai_benchmark', 'sandbox', req, res)) return;
        const body = (await readBody(req)) as { runLiveGemini?: unknown; model?: unknown };
        const runLiveGemini = Boolean(body.runLiveGemini);
        const model: AiProbeModel =
          body.model === 'gemini-helium'
            ? 'gemini-helium'
            : body.model === 'gemini-4-hydrogen'
              ? 'gemini-4-hydrogen'
              : 'gemini-3.5-flash-lite';
        const report = await runAiBoundaryBenchmark({ runLiveGemini, model });
        audit.append({
          actor: user.username,
          role: user.role,
          action: 'qa.ai_benchmark',
          target: 'sandbox',
          outcome: 'ok',
          ip: ipOf(req),
          detail: {
            mode: report.mode,
            model,
            detPassed: report.deterministicSummary.passedCases,
            aiStatus: report.liveGeminiSummary?.status ?? 'skipped',
            verdictCode: report.decision.verdictCode,
          },
        });
        return send(res, 200, { report });
      }

      // ---- audit ----
      if (method === 'GET' && path === '/api/audit') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'audit:read', 'audit.read', 'audit', req, res)) return;
        return send(res, 200, { verify: audit.verify(), entries: audit.list(200) });
      }

      // ---- users (admin) ----
      if (method === 'GET' && path === '/api/users') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'users:manage', 'users.list', 'users', req, res)) return;
        return send(res, 200, { users: auth.listUsers() });
      }

      if (method === 'POST' && path === '/api/users') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'users:manage', 'users.create', 'users', req, res)) return;
        const body = (await readBody(req)) as { username?: unknown; password?: unknown; role?: unknown };
        if (typeof body.username !== 'string' || typeof body.password !== 'string' || !isRole(body.role)) {
          return send(res, 400, { error: 'invalid_body' });
        }
        try {
          const created = auth.addUser(body.username.trim(), body.password, body.role as Role);
          audit.append({
            actor: user.username, role: user.role, action: 'users.create', target: created.id,
            outcome: 'ok', ip: ipOf(req), detail: { role: created.role },
          });
          return send(res, 201, {
            user: { id: created.id, username: created.username, role: created.role, active: true },
            profile: roleProfile(created.role),
          });
        } catch (err) {
          const code = (err as Error).message;
          audit.append({
            actor: user.username, role: user.role, action: 'users.create', target: 'users',
            outcome: 'failed', ip: ipOf(req), detail: { code },
          });
          return send(res, 409, { error: code });
        }
      }

      // ---- reports: the department must be in the user's access map ----
      if (method === 'GET' && (path === '/api/reports/departments' || path === '/api/reports' || path === '/api/reports/export')) {
        const user = authenticate(req, res);
        if (!user) return;
        // Access is decided per department (server/reports/access.ts). A user with no department is refused outright.
        if (departmentsFor(user.role).length === 0) {
          audit.append({ actor: user.username, role: user.role, action: 'reports.view', target: 'reports', outcome: 'denied', ip: ipOf(req) });
          return send(res, 403, { error: 'forbidden', message: 'لا تملك صلاحية عرض أي تقرير.' });
        }
        if (path === '/api/reports/departments') {
          return send(res, 200, {
            departments: departmentsFor(user.role).map((d) => ({ key: d, titleAr: DEPARTMENT_TITLES_AR[d] })),
          });
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        const department = url.searchParams.get('department') ?? '';
        if (!(DEPARTMENTS as readonly string[]).includes(department)) {
          return send(res, 400, { error: 'invalid_department', message: 'القسم غير معروف.' });
        }
        const dept = department as Department;
        if (!canViewDepartment(user.role, dept)) {
          audit.append({ actor: user.username, role: user.role, action: 'reports.view', target: dept, outcome: 'denied', ip: ipOf(req), detail: { department: dept } });
          return send(res, 403, { error: 'forbidden', message: 'لا تملك صلاحية عرض هذا التقرير.' });
        }
        const parsed = parseFilters(Object.fromEntries(url.searchParams.entries()));
        if (!parsed.ok) return send(res, 400, { error: parsed.code, field: parsed.field, message: parsed.message });

        const dataset = deps.loadReportDataset
          ? await deps.loadReportDataset()
          : datasetFromState(store.toPersistedState(), audit.list(audit.count()).reverse(), audit.verify().ok);
        const report = buildDepartmentReport(dept, dataset, parsed.value);
        audit.append({
          actor: user.username,
          role: user.role,
          action: 'reports.view',
          target: dept,
          outcome: 'ok',
          ip: ipOf(req),
          detail: { department: dept, format: path === '/api/reports/export' ? 'csv' : 'json' },
        });

        if (path === '/api/reports/export') {
          if (url.searchParams.get('format') !== 'csv') {
            return send(res, 400, { error: 'invalid_format', message: 'الصيغة المدعومة هي csv فقط.' });
          }
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="report-${dept}.csv"`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(reportToCsv(report));
          return;
        }
        return send(res, 200, report);
      }

      // ---- roles (admin) ----
      if (method === 'GET' && path === '/api/roles') {
        const user = authenticate(req, res);
        if (!user) return;
        if (!authorize(user, 'users:manage', 'roles.list', 'roles', req, res)) return;
        return send(res, 200, { roles: roleCatalog() });
      }

      // ---- change a user's role or active state (admin) ----
      const userMatch = path.match(/^\/api\/users\/([^/]+)$/);
      if (method === 'PATCH' && userMatch) {
        const actor = authenticate(req, res);
        if (!actor) return;
        const target = decodeURIComponent(userMatch[1]);
        if (!authorize(actor, 'users:manage', 'users.update', target, req, res)) return;
        const current = auth.getUser(target);
        if (!current) return send(res, 404, { error: 'user_not_found' });

        const body = (await readBody(req)) as { role?: unknown; active?: unknown };
        const hasRole = body.role !== undefined;
        const hasActive = body.active !== undefined;
        if (!hasRole && !hasActive) return send(res, 400, { error: 'invalid_body' });
        if (hasRole && !isRole(body.role)) return send(res, 400, { error: 'invalid_role' });
        if (hasActive && typeof body.active !== 'boolean') return send(res, 400, { error: 'invalid_body' });

        const nextRole = hasRole ? (body.role as Role) : current.role;
        const nextActive = hasActive ? (body.active as boolean) : current.active;
        const losesAdmin = current.role === 'admin' && current.active && (nextRole !== 'admin' || !nextActive);

        // An admin cannot lock themselves out, and the last active admin cannot be removed.
        if (target === actor.username && (nextRole !== actor.role || !nextActive)) {
          return send(res, 409, { error: 'self_lock', message: 'لا يمكن تغيير دور حسابك أو تعطيله بنفسك.' });
        }
        if (losesAdmin && auth.activeAdminCount() <= 1) {
          return send(res, 409, { error: 'last_admin', message: 'لا يمكن إزالة آخر مدير نشط.' });
        }

        const before = { role: current.role, active: current.active };
        if (hasRole) auth.setRole(target, nextRole);
        if (hasActive) auth.setActive(target, nextActive);
        audit.append({
          actor: actor.username, role: actor.role, action: 'users.update', target: current.id,
          outcome: 'ok', ip: ipOf(req),
          detail: { beforeRole: before.role, beforeActive: before.active, afterRole: nextRole, afterActive: nextActive },
        });
        const updated = auth.getUser(target)!;
        const { passwordHash: _omit, ...publicUser } = updated;
        return send(res, 200, { user: publicUser, profile: roleProfile(updated.role) });
      }

      return send(res, 404, { error: 'not_found' });
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status) return send(res, e.status, { error: e.message });
      return send(res, 500, { error: 'internal' });
    }
  };

  return { handle, SHORTAGE_REASONS };
}
