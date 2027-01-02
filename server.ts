import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createHandler } from './server/app';
import { AuditLog } from './server/audit';
import { AuthService, type User } from './server/auth';
import { loadAuditEntries, loadReportDataset } from './server/db/reads';
import { createPool, migrate, OmsRepository, type StateSnapshot } from './server/db/repository';
import { DbWriter, jobsToPersisted } from './server/db/writer';
import { loadErpAdapterConfig } from './server/integrations/erpAdapter';
import { loadMyFatoorahConfig } from './server/integrations/myfatoorahAdapter';
import type { Job } from './server/jobs';
import { readJsonSnapshot, writeJsonSnapshotAtomic } from './server/persistence';
import { OmsStore, type PersistedStoreState } from './server/store';
import { createInitialErpOutbox, createInitialOrders, generate1000Skus } from './src/data/catalogSeeder';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

async function startServer() {
  const port = Number(process.env.PORT ?? 3000);
  const auditFile = process.env.OMS_AUDIT_FILE ?? './data/audit.jsonl';
  const stateFile = process.env.OMS_STATE_FILE ?? './data/oms-state.json';
  const jobsFile = process.env.OMS_JOBS_FILE ?? './data/jobs.json';
  const usersFile = process.env.OMS_USERS_FILE ?? './data/users.json';
  const adminUser = process.env.OMS_ADMIN_USER ?? 'admin';
  const production = process.env.NODE_ENV === 'production';
  const databaseUrl = process.env.DATABASE_URL;

  const auth = new AuthService();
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
    trustProxy: true,
    jobsFile: writer ? undefined : jobsFile,
    jobsPersist: writer
      ? { initial: jobsToPersisted(savedJobs), hook: (state) => writer!.setJobs(state.jobs) }
      : undefined,
    loadReportDataset: pool
      ? async () => {
          await writer!.flush();
          return loadReportDataset(pool, store.toPersistedState().skus);
        }
      : undefined,
    erpAdapterConfig: loadErpAdapterConfig(),
    myfatoorahConfig: loadMyFatoorahConfig(),
  });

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

  const distDir = path.resolve(process.cwd(), 'dist');

  const httpServer = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (urlPath.startsWith('/api/')) {
      res.on('finish', () => {
        if (req.method !== 'GET' && res.statusCode < 400) {
          try {
            if (writer) writer.setUsers(auth.exportUsers());
            else writeJsonSnapshotAtomic(usersFile, auth.exportUsers(), 0o600);
          } catch (err) {
            console.error('[persist] users save failed:', (err as Error).message);
          }
        }
      });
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
        if (err) {
          console.error('[vite] middleware error:', err);
        }
        if (!res.writableEnded) {
          res.statusCode = err ? 500 : 404;
          res.end(err ? 'Internal Server Error' : 'Not Found');
        }
      });
      return;
    }

    // Production static serving from dist/ with SPA fallback
    const safeRel = path.normalize(decodeURIComponent(urlPath)).replace(/^[/\\]+/, '');
    const candidate = path.resolve(distDir, safeRel);
    const insideDist = candidate === distDir || candidate.startsWith(`${distDir}${path.sep}`);
    const fileToServe =
      insideDist && existsSync(candidate) && statSync(candidate).isFile()
        ? candidate
        : path.join(distDir, 'index.html');

    if (!existsSync(fileToServe)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Build not found. Run npm run build first.');
      return;
    }

    const ext = path.extname(fileToServe).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    });
    res.end(readFileSync(fileToServe));
  });

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(
      `OMS & Storefront server listening on http://0.0.0.0:${port} (storage: ${pool ? 'postgres' : 'files'})`
    );
  });

  const shutdown = async () => {
    httpServer.close();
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

void startServer().catch((err) => {
  console.error('[fatal]', (err as Error).message);
  process.exit(1);
});
