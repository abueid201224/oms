import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { AuditLog } from './audit';
import { AuthService } from './auth';
import { createHandler } from './app';
import { OmsStore } from './store';

const port = Number(process.env.PORT ?? 3001);
const auditFile = process.env.OMS_AUDIT_FILE ?? './data/audit.jsonl';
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
const store = new OmsStore();
const { handle } = createHandler({ store, auth, audit, secureCookie: production });

createServer((req, res) => void handle(req, res)).listen(port, () => {
  console.log(`OMS API listening on http://localhost:${port}`);
});
