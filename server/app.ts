import { IncomingMessage, ServerResponse } from 'node:http';
import { AuditLog } from './audit';
import { AuthService, User } from './auth';
import { can, isRole, Permission, Role } from './rbac';
import { OmsStore, SHORTAGE_REASONS } from './store';

export interface AppDeps {
  store: OmsStore;
  auth: AuthService;
  audit: AuditLog;
  secureCookie?: boolean;
}

const MAX_BODY_BYTES = 64 * 1024;
const SESSION_COOKIE = 'oms_session';
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'oms';

export function createHandler(deps: AppDeps) {
  const { store, auth, audit } = deps;

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage): Promise<unknown> =>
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
      req.on('end', () => {
        if (chunks.length === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('invalid_json'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });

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

    // Every state-changing request must carry a custom header. Browsers cannot add it cross-site without a CORS preflight,
    // which this server does not allow. SameSite=Strict on the cookie is the second layer.
    if (method !== 'GET' && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      return send(res, 403, { error: 'csrf_header_missing' });
    }

    try {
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
          'Path=/',
          'HttpOnly',
          'SameSite=Strict',
          `Max-Age=${8 * 60 * 60}`,
          ...(deps.secureCookie ? ['Secure'] : []),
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
        res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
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
        return send(res, 200, store.snapshot());
      }

      // ---- orders ----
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
          return send(res, 201, { user: { id: created.id, username: created.username, role: created.role, active: true } });
        } catch (err) {
          const code = (err as Error).message;
          audit.append({
            actor: user.username, role: user.role, action: 'users.create', target: 'users',
            outcome: 'failed', ip: ipOf(req), detail: { code },
          });
          return send(res, 409, { error: code });
        }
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
