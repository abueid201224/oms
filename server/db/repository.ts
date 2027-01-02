import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, PoolClient } from 'pg';
import type { User } from '../auth';
import type { AuditEntry } from '../audit';
import type { ErpOutboxEvent, SimpleSku, StoreOrder } from '../../src/types/catalog';

/** The runtime state the store keeps in memory. Kept structural so this module does not import the store. */
export interface StateSnapshot {
  version?: number;
  skus: SimpleSku[];
  orders: StoreOrder[];
  outbox: ErpOutboxEvent[];
  shortages: { id: string; orderId: string; sku: string; missingQty: number; reason: string; approvedBy: string; approvedAt: string }[];
  erpSystem: string;
  erpOffline: boolean;
  seq: number;
  [extra: string]: unknown;
}

export interface DbConfig {
  url: string;
  /** PEM text of the CA certificate. When set, the server verifies the database certificate against it. */
  caPem?: string;
}

const MIGRATION_LOCK_ID = 424242;

export function createPool(cfg: DbConfig): Pool {
  const pool = new Pool({
    connectionString: cfg.url,
    ssl: cfg.caPem ? { ca: cfg.caPem, rejectUnauthorized: true } : undefined,
    max: 5,
    idleTimeoutMillis: 30_000,
  });
  // An idle connection can fail when the database restarts. Without a listener Node would exit the process.
  // The failed connection is dropped and the next request opens a new one.
  pool.on('error', (err) => console.error('[db] idle connection error:', err.message));
  return pool;
}

/** Applies every migration file in order, once each. A lock stops two instances from migrating at the same time. */
export async function migrate(pool: Pool, dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations')): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const done = new Set(
      (await client.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version)
    );
    const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      const sql = readFileSync(join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
        await client.query('COMMIT');
        applied.push(version);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${version} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    client.release();
  }
  return applied;
}

/** Converts the date formats used in the app to a timestamp. Seed orders use "YYYY-MM-DD HH:mm" in UTC. */
export function toTimestamp(value: string): string {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(value);
  const iso = m ? `${m[1]}T${m[2]}:00.000Z` : value;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`unparseable date: ${value}`);
  return new Date(t).toISOString();
}

const ORDER_COLUMNS = `id text, customer_id text, city text, status text, payment_method text, payment_status text,
  carrier text, total_sar numeric, credit_charged_sar numeric, created_at timestamptz, cancelled boolean,
  on_hold boolean, label_printed boolean, shipping_status text`;

const ORDER_UPSERT = `INSERT INTO orders (id, customer_id, city, status, payment_method, payment_status, carrier,
    total_sar, credit_charged_sar, created_at, cancelled, on_hold, label_printed, shipping_status, updated_at)
  SELECT id, customer_id, city, status, payment_method, payment_status, carrier, total_sar, credit_charged_sar,
    created_at, cancelled, on_hold, label_printed, shipping_status, now()
  FROM jsonb_to_recordset($1::jsonb) AS x(${ORDER_COLUMNS})
  ON CONFLICT (id) DO UPDATE SET
    status = EXCLUDED.status, payment_status = EXCLUDED.payment_status, carrier = EXCLUDED.carrier,
    total_sar = EXCLUDED.total_sar, credit_charged_sar = EXCLUDED.credit_charged_sar,
    cancelled = EXCLUDED.cancelled, on_hold = EXCLUDED.on_hold, label_printed = EXCLUDED.label_printed,
    shipping_status = EXCLUDED.shipping_status, updated_at = now()`;

export class OmsRepository {
  constructor(private readonly pool: Pool) {}

  /** Returns the last saved runtime state, or null before the first save. */
  async loadSnapshot(): Promise<StateSnapshot | null> {
    const res = await this.pool.query<{ data: StateSnapshot }>('SELECT data FROM oms_snapshot WHERE id = 1');
    return res.rows[0]?.data ?? null;
  }

  /**
   * Writes the full state in one transaction: the snapshot, the normalized order and ERP rows, accounts and jobs.
   * Either all of it is saved or none of it, so reports never see a half-written order.
   */
  async saveState(state: StateSnapshot, users: User[], jobs: unknown[]): Promise<void> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO oms_snapshot (id, data, saved_at) VALUES (1, $1::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, saved_at = now()`,
        [JSON.stringify(state)]
      );

      const orderRows = state.orders.map((o) => ({
        id: o.id,
        customer_id: o.customerId,
        city: o.city,
        status: o.status,
        payment_method: o.paymentMethod,
        payment_status: o.paymentStatus ?? null,
        carrier: o.carrier ?? null,
        total_sar: o.totalSar,
        credit_charged_sar: o.creditChargedSar ?? 0,
        created_at: toTimestamp(o.createdAt),
        cancelled: Boolean(o.cancelled),
        on_hold: Boolean(o.onHold),
        label_printed: Boolean(o.labelPrinted),
        shipping_status: o.shippingStatus ?? null,
      }));
      if (orderRows.length > 0) await client.query(ORDER_UPSERT, [JSON.stringify(orderRows)]);

      const orderIds = state.orders.map((o) => o.id);
      if (orderIds.length > 0) {
        await client.query('DELETE FROM order_items WHERE order_id = ANY($1::text[])', [orderIds]);
        const items = state.orders.flatMap((o) =>
          o.items.map((it, idx) => ({
            order_id: o.id,
            line_no: idx + 1,
            sku: it.sku,
            qty: it.qty,
            picked_qty: it.pickedQty,
            unit_price_sar: it.unitPriceSar,
            warehouse: it.warehouse,
          }))
        );
        if (items.length > 0) {
          await client.query(
            `INSERT INTO order_items (order_id, line_no, sku, qty, picked_qty, unit_price_sar, warehouse)
             SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(order_id text, line_no int, sku text, qty int,
               picked_qty int, unit_price_sar numeric, warehouse text)`,
            [JSON.stringify(items)]
          );
        }
      }

      if (state.shortages.length > 0) {
        const rows = state.shortages.map((s) => ({
          id: s.id,
          order_id: s.orderId,
          sku: s.sku,
          missing_qty: s.missingQty,
          reason: s.reason,
          approved_by: s.approvedBy,
          approved_at: toTimestamp(s.approvedAt),
        }));
        await client.query(
          `INSERT INTO shortages SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, order_id text, sku text,
             missing_qty int, reason text, approved_by text, approved_at timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [JSON.stringify(rows)]
        );
      }

      if (state.outbox.length > 0) {
        const rows = state.outbox.map((e) => ({
          id: e.id,
          order_id: e.orderId,
          sku: e.sku,
          qty: e.qty,
          erp_system: e.erpSystem,
          status: e.status,
          attempts: e.attempts,
          created_at: toTimestamp(e.createdAt),
          last_error: e.lastError ?? null,
        }));
        await client.query(
          `INSERT INTO erp_outbox SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, order_id text, sku text,
             qty int, erp_system text, status text, attempts int, created_at timestamptz, last_error text)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
             last_error = EXCLUDED.last_error`,
          [JSON.stringify(rows)]
        );
      }

      for (const u of users) {
        await client.query(
          `INSERT INTO app_users (id, username, role, active, password_hash, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, active = EXCLUDED.active,
             password_hash = EXCLUDED.password_hash, updated_at = now()`,
          [u.id, u.username, u.role, u.active, u.passwordHash]
        );
      }

      for (const j of jobs as { id: string }[]) {
        await client.query(
          `INSERT INTO jobs (id, data, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [j.id, JSON.stringify(j)]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async loadUsers(): Promise<User[]> {
    const res = await this.pool.query<{ id: string; username: string; role: User['role']; active: boolean; password_hash: string }>(
      'SELECT id, username, role, active, password_hash FROM app_users ORDER BY username'
    );
    return res.rows.map((r) => ({ id: r.id, username: r.username, role: r.role, active: r.active, passwordHash: r.password_hash }));
  }

  async loadJobs(): Promise<unknown[]> {
    const res = await this.pool.query<{ data: unknown }>('SELECT data FROM jobs ORDER BY updated_at');
    return res.rows.map((r) => r.data);
  }

  /** Stores one audit entry. Re-inserting the same entry does nothing, so retries are safe. */
  async appendAudit(entry: AuditEntry): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_events (hash, seq, at, actor, role, action, target, outcome, ip, detail, prev_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
       ON CONFLICT (hash) DO NOTHING`,
      [entry.hash, entry.seq, entry.at, entry.actor, entry.role, entry.action, entry.target, entry.outcome, entry.ip, JSON.stringify(entry.detail), entry.prevHash]
    );
  }
}
