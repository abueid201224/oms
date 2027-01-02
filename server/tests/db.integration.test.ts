/**
 * Runs only when OMS_TEST_DATABASE_URL is set AND OMS_TEST_CONFIRM_DROP=yes, because it drops the OMS tables first.
 * Example (local): OMS_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres OMS_TEST_CONFIRM_DROP=yes npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, migrate, OmsRepository, type StateSnapshot } from '../db/repository';
import { DbWriter } from '../db/writer';
import { loadAuditEntries, loadReportDataset } from '../db/reads';
import { AuditLog } from '../audit';
import { AuthService } from '../auth';
import { OmsStore } from '../store';
import { datasetFromState } from '../reports/dataset';
import { buildDepartmentReport } from '../reports/metrics';
import { DEPARTMENTS } from '../reports/access';
import { generate1000Skus, createInitialErpOutbox, createInitialOrders } from '../../src/data/catalogSeeder';

const url = process.env.OMS_TEST_DATABASE_URL;
const enabled = Boolean(url) && process.env.OMS_TEST_CONFIRM_DROP === 'yes';
const opts = { skip: enabled ? false : 'set OMS_TEST_DATABASE_URL and OMS_TEST_CONFIRM_DROP=yes' };

async function resetDatabase(pool: ReturnType<typeof createPool>): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS order_items, shortages, erp_outbox, orders, audit_events, app_users, jobs,
    oms_snapshot, schema_migrations CASCADE`);
}

function seededStore() {
  const skus = generate1000Skus();
  const orders = createInitialOrders(skus);
  const store = new OmsStore({ skus, orders, outbox: createInitialErpOutbox(orders) });
  return store;
}

test('migrate applies the schema once and is idempotent', opts, async () => {
  const pool = createPool({ url: url! });
  try {
    await resetDatabase(pool);
    assert.deepEqual(await migrate(pool), ['001_init', '002_enable_rls']);
    assert.deepEqual(await migrate(pool), []);
    const tables = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
    const names = tables.rows.map((r) => r.table_name);
    for (const t of ['oms_snapshot', 'orders', 'order_items', 'shortages', 'erp_outbox', 'audit_events', 'app_users', 'jobs']) {
      assert.ok(names.includes(t), `missing table ${t}`);
    }
    const rls = await pool.query(
      `SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity
         AND relname = ANY($1::text[])`,
      [['oms_snapshot', 'orders', 'order_items', 'shortages', 'erp_outbox', 'audit_events', 'app_users', 'jobs']]
    );
    assert.deepEqual(rls.rows, [], 'every OMS table must have row level security enabled');
  } finally {
    await pool.end();
  }
});

test('state round trip: saved snapshot and users restore exactly', opts, async () => {
  const pool = createPool({ url: url! });
  try {
    await resetDatabase(pool);
    await migrate(pool);
    const repo = new OmsRepository(pool);
    const store = seededStore();
    const auth = new AuthService();
    auth.addUser('admin', 'correct-horse-battery', 'admin');
    await repo.saveState(store.toPersistedState() as unknown as StateSnapshot, auth.exportUsers(), []);

    const snap = (await repo.loadSnapshot()) as unknown as { orders: unknown[]; skus: unknown[] };
    assert.equal(snap.orders.length, store.toPersistedState().orders.length);
    assert.equal(snap.skus.length, 1000);
    const users = await repo.loadUsers();
    assert.deepEqual(users.map((u) => [u.username, u.role, u.active]), [['admin', 'admin', true]]);
  } finally {
    await pool.end();
  }
});

test('reports from database rows match reports from memory for every department and filter', opts, async () => {
  const pool = createPool({ url: url! });
  try {
    await resetDatabase(pool);
    await migrate(pool);
    const repo = new OmsRepository(pool);
    const store = seededStore();
    const state = store.toPersistedState();
    await repo.saveState(state as unknown as StateSnapshot, [], []);

    const now = new Date('2027-01-03T00:00:00.000Z');
    const memory = datasetFromState(state, [], true);
    const fromDb = await loadReportDataset(pool, state.skus);
    const filterSets = [{}, { warehouse: 'RUH' as const }, { from: '2026-12-31', to: '2027-01-01' }, { status: 'Pending' as const }];
    const norm = (r: ReturnType<typeof buildDepartmentReport>) => ({
      kpis: r.kpis,
      tables: r.tables.map((t) => ({ ...t, rows: t.rows.map((row) => JSON.stringify(row)).sort() })),
    });
    for (const filters of filterSets) {
      for (const dept of DEPARTMENTS) {
        const a = norm(buildDepartmentReport(dept, memory, filters, now));
        const b = norm(buildDepartmentReport(dept, fromDb, filters, now));
        assert.deepEqual(b, a, `${dept} ${JSON.stringify(filters)} differs between memory and database`);
      }
    }
  } finally {
    await pool.end();
  }
});

test('audit chain survives a restart through the database and rejects duplicate inserts safely', opts, async () => {
  const pool = createPool({ url: url! });
  try {
    await resetDatabase(pool);
    await migrate(pool);
    const repo = new OmsRepository(pool);
    const log = new AuditLog();
    const entries = [1, 2, 3].map((i) =>
      log.append({ actor: 'admin', role: 'admin', action: 'test.event', target: `t${i}`, outcome: 'ok', ip: '127.0.0.1', detail: { n: i } })
    );
    for (const e of entries) await repo.appendAudit(e);
    await repo.appendAudit(entries[0]); // retry of an already stored row
    const restored = await loadAuditEntries(pool);
    assert.equal(restored.length, 3);
    assert.equal(new AuditLog(undefined, undefined, undefined, restored).verify().ok, true);
  } finally {
    await pool.end();
  }
});

test('writer batches changes and flush waits for the saved state', opts, async () => {
  const pool = createPool({ url: url! });
  try {
    await resetDatabase(pool);
    await migrate(pool);
    const repo = new OmsRepository(pool);
    const store = seededStore();
    const writer = new DbWriter(repo, { delayMs: 10, onError: (e) => { throw e; } });
    writer.setUsers([]);
    writer.setJobs([]);
    writer.stateChanged(store.toPersistedState() as never);
    await writer.flush();
    assert.notEqual(await repo.loadSnapshot(), null);
  } finally {
    await pool.end();
  }
});
