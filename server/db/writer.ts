import type { AuditEntry } from '../audit';
import type { User } from '../auth';
import type { Job, PersistedJobs } from '../jobs';
import type { OmsRepository, StateSnapshot } from './repository';

/** Rebuilds the job queue's index (sequence and idempotency keys) from the saved job rows. */
export function jobsToPersisted(jobs: Job[]): PersistedJobs {
  let seq = 0;
  for (const j of jobs) {
    const n = Number(j.id.split('-').pop());
    if (Number.isFinite(n)) seq = Math.max(seq, n);
  }
  return { seq, jobs, byKey: jobs.map((j) => [`${j.actor}|${j.kind}|${j.idempotencyKey}`, j.id] as [string, string]) };
}

export interface DbWriterOptions {
  /** Changes are batched: a save runs this long after the last change. */
  delayMs?: number;
  onError?: (err: unknown) => void;
}

/**
 * Write-behind saves to the database. Saves run one at a time, in order, each from a copy of the state taken when it
 * starts, so a slow write never interleaves with a later one. Audit rows are appended in their own queue.
 */
export class DbWriter {
  private state?: StateSnapshot;
  private users?: User[];
  private jobs?: Job[];
  private dirty = false;
  private timer?: ReturnType<typeof setTimeout>;
  private saves: Promise<void> = Promise.resolve();
  private audits: Promise<void> = Promise.resolve();
  /** The error of the most recent failed save or audit write. Cleared by the next successful one. */
  private failure?: unknown;
  private readonly delayMs: number;
  private readonly onError: (err: unknown) => void;

  constructor(private readonly repo: OmsRepository, opts: DbWriterOptions = {}) {
    this.delayMs = opts.delayMs ?? 200;
    this.onError = opts.onError ?? ((err) => console.error('[db] write failed:', (err as Error).message));
  }

  stateChanged(state: StateSnapshot): void {
    this.state = state;
    this.markDirty();
  }

  setUsers(users: User[]): void {
    this.users = users;
    this.markDirty();
  }

  setJobs(jobs: Job[]): void {
    this.jobs = jobs;
    this.markDirty();
  }

  auditAppended(entry: AuditEntry): void {
    this.audits = this.audits.then(async () => {
      try {
        await this.repo.appendAudit(entry);
      } catch (err) {
        this.failure = err;
        this.onError(err);
      }
    });
  }

  /**
   * Saves any pending change now and waits until every queued save and audit row has landed.
   * Rejects if a write failed, so a caller never reports success for a change that was not stored.
   */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.enqueueSave();
    await this.saves;
    await this.audits;
    if (this.failure !== undefined) throw this.failure;
  }

  private markDirty(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.enqueueSave();
    }, this.delayMs);
  }

  private enqueueSave(): void {
    // The first save needs all three parts; until then the change stays pending.
    if (!this.dirty || !this.state || !this.users || !this.jobs) return;
    this.dirty = false;
    const state = structuredClone(this.state);
    const users = structuredClone(this.users);
    const jobs = structuredClone(this.jobs);
    this.saves = this.saves.then(async () => {
      try {
        await this.repo.saveState(state, users, jobs);
        this.failure = undefined;
      } catch (err) {
        // Keep the change pending so the next flush retries it.
        this.dirty = true;
        this.failure = err;
        this.onError(err);
      }
    });
  }
}
