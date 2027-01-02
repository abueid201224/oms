import { createServer, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { AuditLog } from './audit';
import { AuthService, User } from './auth';
import { createHandler } from './app';
import { OmsStore, type PersistedStoreState } from './store';
import type { Job } from './jobs';
import { loadErpAdapterConfig } from './integrations/erpAdapter';
import { loadMyFatoorahConfig } from './integrations/myfatoorahAdapter';
import { readJsonSnapshot, writeJsonSnapshotAtomic } from './persistence';
import { createStaticHandler } from './static';
import { createPool, migrate, OmsRepository, type StateSnapshot } from './db/repository';
import { DbWriter, jobsToPersisted } from './db/writer';
import { loadAuditEntries, loadReportDataset } from './db/reads';
import { createInitialErpOutbox, createInitialOrders, generate1000Skus } from '../src/data/catalogSeeder';

const port = Number(process.env.PORT ?? 3001);
const auditFile = process.env.OMS_AUDIT_FILE ?? './data/audit.jsonl';
const stateFile = process.env.OMS_STATE_FILE ?? './data/oms-state.json';
const jobsFile = process.env.OMS_JOBS_FILE ?? './data/jobs.json';
const usersFile = process.env.OMS_USERS_FILE ?? './data/users.json';
const webDir = process.env.OMS_WEB_DIR ?? './dist';
const adminUser = process.env.OMS_ADMIN_USER ?? 'admin';
const production = process.env.NODE_ENV === 'production';
const databaseUrl = process.env.DATABASE_URL;

/**
 * Holds a mutating response until its change is stored. The status and body are sent only after the flush
 * succeeds, so a client never sees success for a change that is still only in memory. If the save fails the
 * client gets 503 and is told to check the state before retrying.
 */
function holdUntilDurable(res: ServerResponse, writer: DbWriter, syncAccounts: () => void): void {
  const realWriteHead = res.writeHead.bind(res) as (...args: unknown[]) => ServerResponse;
  const realEnd = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
  let head: unknown[] | undefined;
  res.writeHead = ((...args: unknown[]) => {
    head = args;
    return res;
  }) as typeof res.writeHead;
  res.end = ((...args: unknown[]) => {
    // Accounts can change during the request, so copy them into the writer before the flush.
    syncAccounts();
    writer.flush().then(
      () => {
        if (head) realWriteHead(...head);
        realEnd(...args);
      },
      () => {
        realWriteHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        realEnd(
          JSON.stringify({
            error: 'persist_failed',
            message: 'تعذّر تأكيد حفظ التغيير في قاعدة البيانات. تحقّق من حالة الطلب قبل إعادة المحاولة.',
          })
        );
      }
    );
    return res;
  }) as typeof res.end;
}

async function main() {
  const auth = new AuthService();
  // With DATABASE_URL set, the database is the source of truth. Otherwise the JSON files are used, as before.
  const pool = databaseUrl
    ? createPool({ url: databaseUrl, caPem: process.env.DATABASE_SSL_CA || undefined })
    : undefined;
  const repo = pool ? new OmsRepository(pool) : undefined;
  let writer: DbWriter | undefined;
  let savedState: StateSnapshot | null = null;
  let savedJobs: Job[] = [];
  let auditSeed: Awaited<ReturnType<typeof loadAuditEntries>> | undefined;

  if (pool && repo) {
    const applied = await migrate(pool);
    console.log(`[db] migrations applied now: ${applied.length ? applied.join(', ') : 'none (schema up to date)'}`);
    const users = await repo.loadUsers();
    if (users.length > 0) auth.importUsers(users);
    savedState = await repo.loadSnapshot();
    savedJobs = (await repo.loadJobs()) as Job[];
    auditSeed = await loadAuditEntries(pool);
    writer = new DbWriter(repo);
  } else {
    // Saved accounts first, so users created through the admin screen survive a restart.
    const savedUsers = readJsonSnapshot<User[]>(usersFile);
    if (savedUsers) auth.importUsers(savedUsers);
  }

  let adminPassword = process.env.OMS_ADMIN_PASSWORD;
  if (!adminPassword) {
    if (production) {
      console.error('OMS_ADMIN_PASSWORD is required in production.');
      process.exit(1);
    }
    adminPassword = randomBytes(12).toString('base64url');
    console.log(`[dev] Generated admin password for "${adminUser}" (shown once): ${adminPassword}`);
  }
  // The configured password is authoritative for the bootstrap admin on every start.
  auth.ensureAdmin(adminUser, adminPassword);
  writer?.setUsers(auth.exportUsers());

  const audit = new AuditLog(auditFile, undefined, writer ? (e) => writer!.auditAppended(e) : undefined, auditSeed);
  const seedSkus = generate1000Skus();
  const seedOrders = createInitialOrders(seedSkus);
  const store = new OmsStore({
    skus: seedSkus,
    orders: seedOrders,
    outbox: createInitialErpOutbox(seedOrders),
    persistFile: writer ? undefined : stateFile,
    initialState: (savedState as unknown as PersistedStoreState | null) ?? undefined,
    persistHook: writer ? (state) => writer!.stateChanged(state as unknown as StateSnapshot) : undefined,
  });
  writer?.setJobs(savedJobs);

  const { handle } = createHandler({
    store,
    auth,
    audit,
    secureCookie: production,
    // The service runs behind a platform proxy, so the client address comes from the forwarded header.
    trustProxy: true,
    jobsFile: writer ? undefined : jobsFile,
    jobsPersist: writer
      ? { initial: jobsToPersisted(savedJobs), hook: (state) => writer!.setJobs(state.jobs) }
      : undefined,
    loadReportDataset: pool
      ? async () => {
          // Reports read the rows, so wait for pending saves first.
          await writer!.flush();
          return loadReportDataset(pool, store.toPersistedState().skus);
        }
      : undefined,
    erpAdapterConfig: loadErpAdapterConfig(),
    myfatoorahConfig: loadMyFatoorahConfig(),
  });

  const serveStatic = createStaticHandler(webDir);
  // Development serves the front end through Vite for hot reload. Production serves the built files.
  const vite = !production
    ? await (await import('vite')).createServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR !== 'true',
          watch: process.env.DISABLE_HMR === 'true' ? null : {},
        },
        appType: 'spa',
      })
    : null;

  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/api/')) {
      // Accounts change only through the API, so save them after any successful change (file mode).
      res.on('finish', () => {
        if (!writer && req.method !== 'GET' && res.statusCode < 400) {
          try {
            writeJsonSnapshotAtomic(usersFile, auth.exportUsers(), 0o600);
          } catch (err) {
            console.error('[persist] users save failed:', (err as Error).message);
          }
        }
      });
      if (writer && req.method !== 'GET') holdUntilDurable(res, writer, () => writer!.setUsers(auth.exportUsers()));
      void handle(req, res).catch((err) => {
        console.error('[api] unhandled error:', err);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'internal' }));
        }
      });
      return;
    }
    if (vite) {
      vite.middlewares(req, res, (err?: unknown) => {
        if (err) console.error('[vite] middleware error:', err);
        if (!res.writableEnded) {
          res.statusCode = err ? 500 : 404;
          res.end(err ? 'Internal Server Error' : 'Not Found');
        }
      });
      return;
    }
    serveStatic(req, res);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(
      `OMS listening on http://0.0.0.0:${port} (API: /api, ${vite ? 'dev: vite' : `pages: ${webDir}`}, storage: ${pool ? 'postgres' : 'files'})`
    );
  });

  const shutdown = async () => {
    server.close();
    try {
      await writer?.flush();
      await pool?.end();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error('[fatal]', (err as Error).message);
  process.exit(1);
});
