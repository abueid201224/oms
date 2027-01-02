import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { AuditLog } from './audit';
import { AuthService, User } from './auth';
import { createHandler } from './app';
import { OmsStore } from './store';
import { loadErpAdapterConfig } from './integrations/erpAdapter';
import { loadMyFatoorahConfig } from './integrations/myfatoorahAdapter';
import { readJsonSnapshot, writeJsonSnapshotAtomic } from './persistence';
import { createStaticHandler } from './static';
import { createInitialErpOutbox, createInitialOrders, generate1000Skus } from '../src/data/catalogSeeder';

const port = Number(process.env.PORT ?? 3001);
const auditFile = process.env.OMS_AUDIT_FILE ?? './data/audit.jsonl';
const stateFile = process.env.OMS_STATE_FILE ?? './data/oms-state.json';
const jobsFile = process.env.OMS_JOBS_FILE ?? './data/jobs.json';
const usersFile = process.env.OMS_USERS_FILE ?? './data/users.json';
const webDir = process.env.OMS_WEB_DIR ?? './dist';
const adminUser = process.env.OMS_ADMIN_USER ?? 'admin';
const production = process.env.NODE_ENV === 'production';

const auth = new AuthService();
// Saved accounts first, so users created through the admin screen survive a restart.
const savedUsers = readJsonSnapshot<User[]>(usersFile);
if (savedUsers) auth.importUsers(savedUsers);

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
  jobsFile,
  erpAdapterConfig: loadErpAdapterConfig(),
  myfatoorahConfig: loadMyFatoorahConfig(),
});

const serveStatic = createStaticHandler(webDir);

createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path.startsWith('/api/')) {
    // Accounts change only through the API, so save them after any successful change.
    res.on('finish', () => {
      if (req.method !== 'GET' && res.statusCode < 400) {
        try {
          writeJsonSnapshotAtomic(usersFile, auth.exportUsers(), 0o600);
        } catch (err) {
          console.error('[persist] users save failed:', (err as Error).message);
        }
      }
    });
    void handle(req, res);
    return;
  }
  serveStatic(req, res);
}).listen(port, () => {
  console.log(`OMS listening on http://localhost:${port} (API: /api, pages: ${webDir})`);
});
