import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { createHandler } from './server/app';
import { AuditLog } from './server/audit';
import { AuthService } from './server/auth';
import { loadErpAdapterConfig } from './server/integrations/erpAdapter';
import { loadMyFatoorahConfig } from './server/integrations/myfatoorahAdapter';
import { OmsStore } from './server/store';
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
  const adminUser = process.env.OMS_ADMIN_USER ?? 'admin';
  const production = process.env.NODE_ENV === 'production';

  const auth = new AuthService();
  let adminPassword = process.env.OMS_ADMIN_PASSWORD;
  if (!adminPassword) {
    if (production) {
      console.error('OMS_ADMIN_PASSWORD is required in production.');
      process.exit(1);
    }
    adminPassword = randomBytes(12).toString('base64url');
    console.log(`[dev] Generated admin password for "${adminUser}" (shown once): ${adminPassword}`);
  }
  auth.addUser(adminUser, adminPassword, 'admin');

  const audit = new AuditLog(auditFile);
  const seedSkus = generate1000Skus();
  const seedOrders = createInitialOrders(seedSkus);
  const store = new OmsStore({
    skus: seedSkus,
    orders: seedOrders,
    outbox: createInitialErpOutbox(seedOrders),
    persistFile: stateFile,
  });
  const { handle } = createHandler({
    store,
    auth,
    audit,
    secureCookie: production,
    trustProxy: true,
    jobsFile,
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

  createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (urlPath.startsWith('/api/')) {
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
  }).listen(port, '0.0.0.0', () => {
    console.log(`OMS & Storefront server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
