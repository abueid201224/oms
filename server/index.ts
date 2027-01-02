import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { AuditLog } from './audit';
import { AuthService } from './auth';
import { createHandler } from './app';
import { OmsStore } from './store';
import { loadErpAdapterConfig } from './integrations/erpAdapter';
import { loadMyFatoorahConfig } from './integrations/myfatoorahAdapter';
import { createInitialErpOutbox, createInitialOrders, generate1000Skus } from '../src/data/catalogSeeder';

const port = Number(process.env.PORT ?? 3001);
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
  jobsFile,
  erpAdapterConfig: loadErpAdapterConfig(),
  myfatoorahConfig: loadMyFatoorahConfig(),
});

createServer((req, res) => void handle(req, res)).listen(port, () => {
  console.log(`OMS API listening on http://localhost:${port}`);
});
