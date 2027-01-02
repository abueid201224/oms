import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { AuditLog } from './audit';
import { AuthService, User } from './auth';
import { createHandler } from './app';
import { OmsStore } from './store';
import { ConfigError, loadConfig } from './config';
import { createDebouncedSaver, readJsonFile, writeJsonFileAtomic } from './persistence';
import { createStaticHandler } from './static';

let cfg: ReturnType<typeof loadConfig>;
try {
  cfg = loadConfig();
} catch (err) {
  console.error(err instanceof ConfigError ? `Configuration error: ${err.message}` : err);
  process.exit(1);
}

// Users first, so a saved admin account survives restarts.
const auth = new AuthService();
try {
  const savedUsers = readJsonFile<User[]>(cfg.usersFile);
  if (savedUsers) auth.importUsers(savedUsers);
} catch (err) {
  console.error(`Cannot read users file "${cfg.usersFile}": ${(err as Error).message}`);
  process.exit(1);
}

let adminPassword = cfg.adminPassword;
if (!adminPassword) {
  if (cfg.production) {
    console.error('OMS_ADMIN_PASSWORD is required in production.');
    process.exit(1);
  }
  adminPassword = randomBytes(12).toString('base64url');
  console.log(`[dev] Generated admin password for "${cfg.adminUser}" (shown once): ${adminPassword}`);
}
if (adminPassword.length < 12) {
  console.error('OMS_ADMIN_PASSWORD must be at least 12 characters.');
  process.exit(1);
}
auth.ensureAdmin(cfg.adminUser, adminPassword);

const audit = new AuditLog(cfg.auditFile);
const store = new OmsStore();
try {
  const savedState = readJsonFile(cfg.stateFile);
  if (savedState) store.importState(savedState);
} catch (err) {
  console.error(`Cannot read state file "${cfg.stateFile}": ${(err as Error).message}`);
  process.exit(1);
}

const { handle, jobs } = createHandler({
  store,
  auth,
  audit,
  secureCookie: cfg.production,
  erp: cfg.erp,
  payments: cfg.payments,
});

try {
  const savedJobs = readJsonFile(cfg.jobsFile);
  if (savedJobs) jobs.import(savedJobs);
} catch (err) {
  console.error(`Cannot read jobs file "${cfg.jobsFile}": ${(err as Error).message}`);
  process.exit(1);
}

const saver = createDebouncedSaver(() => {
  writeJsonFileAtomic(cfg.usersFile, auth.exportUsers());
  writeJsonFileAtomic(cfg.stateFile, store.exportState());
  writeJsonFileAtomic(cfg.jobsFile, jobs.export());
}, 250);

const serveStatic = createStaticHandler(cfg.webDir);

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path.startsWith('/api/')) {
    res.on('finish', () => {
      if (req.method !== 'GET' && res.statusCode < 400) saver.schedule();
    });
    void handle(req, res);
    return;
  }
  serveStatic(req, res);
});

// Save pending changes before the process exits, so a clean stop loses nothing.
const shutdown = () => {
  saver.flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(cfg.port, () => {
  console.log(`OMS listening on http://localhost:${cfg.port} (API: /api, pages: ${cfg.webDir})`);
});
