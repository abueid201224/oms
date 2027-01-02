import { readJsonSnapshot, writeJsonSnapshotAtomic } from './persistence';

export type JobKind = 'shipping' | 'labels';

export interface JobResult {
  orderId: string;
  status: 'ok' | 'skipped' | 'failed';
  code?: string;
  message?: string;
}

export interface Job {
  id: string;
  kind: JobKind;
  actor: string;
  role: string;
  userProcess: string;
  fromApp?: string;
  carrier?: string;
  idempotencyKey: string;
  orderIds: string[];
  status: 'queued' | 'running' | 'done';
  total: number;
  processed: number;
  results: JobResult[];
  createdAt: string;
  finishedAt?: string;
}

export interface JobSubmit {
  kind: JobKind;
  actor: string;
  role: string;
  userProcess: string;
  fromApp?: string;
  carrier?: string;
  idempotencyKey: string;
  orderIds: string[];
}

export interface PersistedJobs {
  seq: number;
  jobs: Job[];
  byKey: [string, string][];
}

/** Bulk actions run in the background so a request never waits for a whole batch. */
export class JobQueue {
  private jobs = new Map<string, Job>();
  /** Idempotency: the same actor re-sending the same key gets the existing job back. */
  private byKey = new Map<string, string>();
  private seq = 0;

  constructor(
    private runOne: (job: Job, orderId: string) => JobResult,
    private onDone: (job: Job) => void,
    private chunk = 25,
    private readonly persistFile?: string,
    /** Database mode: the caller loads the jobs it saved and receives each change here instead of a file. */
    private readonly persistHook?: (state: PersistedJobs) => void,
    initial?: PersistedJobs
  ) {
    const snap = initial ?? (persistFile ? readJsonSnapshot<PersistedJobs>(persistFile) : undefined);
    {
      if (snap) {
        this.seq = snap.seq ?? 0;
        this.jobs = new Map((snap.jobs ?? []).map((j) => [j.id, j]));
        this.byKey = new Map(snap.byKey ?? []);
        for (const job of this.jobs.values()) {
          if (job.status !== 'done') {
            void this.run(job);
          }
        }
      }
    }
  }

  private persist(): void {
    if (!this.persistFile && !this.persistHook) return;
    const state: PersistedJobs = {
      seq: this.seq,
      jobs: Array.from(this.jobs.values()),
      byKey: Array.from(this.byKey.entries()),
    };
    if (this.persistHook) {
      this.persistHook(state);
      return;
    }
    writeJsonSnapshotAtomic(this.persistFile!, state);
  }

  submit(input: JobSubmit, now = new Date()): { job: Job; created: boolean } {
    const keyId = `${input.actor}|${input.kind}|${input.idempotencyKey}`;
    const existingId = this.byKey.get(keyId);
    if (existingId) return { job: this.jobs.get(existingId)!, created: false };

    this.seq += 1;
    const job: Job = {
      id: `JOB-${now.getTime().toString(36)}-${this.seq}`,
      kind: input.kind,
      actor: input.actor,
      role: input.role,
      userProcess: input.userProcess,
      fromApp: input.fromApp,
      carrier: input.carrier,
      idempotencyKey: input.idempotencyKey,
      orderIds: [...input.orderIds],
      status: 'queued',
      total: input.orderIds.length,
      processed: 0,
      results: [],
      createdAt: now.toISOString(),
    };
    this.jobs.set(job.id, job);
    this.byKey.set(keyId, job.id);
    this.persist();
    void this.run(job);
    return { job, created: true };
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  private async run(job: Job): Promise<void> {
    job.status = 'running';
    const remaining = job.orderIds.slice(job.results.length);
    for (const orderId of remaining) {
      try {
        job.results.push(this.runOne(job, orderId));
      } catch {
        job.results.push({ orderId, status: 'failed', code: 'internal', message: 'خطأ داخلي أثناء معالجة الطلب.' });
      }
      job.processed = job.results.length;
      if (job.processed % this.chunk === 0) {
        this.persist();
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    job.status = 'done';
    job.finishedAt = new Date().toISOString();
    this.persist();
    this.onDone(job);
  }
}

export function summarize(job: Job): { ok: number; skipped: number; failed: number } {
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const r of job.results) {
    if (r.status === 'ok') ok += 1;
    else if (r.status === 'skipped') skipped += 1;
    else failed += 1;
  }
  return { ok, skipped, failed };
}
