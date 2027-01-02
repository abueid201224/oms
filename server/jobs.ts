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
  status: 'queued' | 'running' | 'done';
  total: number;
  processed: number;
  results: JobResult[];
  /** Kept so an interrupted job can report which orders were never processed. */
  orderIds: string[];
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

/** Bulk actions run in the background so a request never waits for a whole batch. */
export class JobQueue {
  private jobs = new Map<string, Job>();
  /** Idempotency: the same actor re-sending the same key gets the existing job back. */
  private byKey = new Map<string, string>();
  private seq = 0;

  constructor(
    private runOne: (job: Job, orderId: string) => JobResult,
    private onDone: (job: Job) => void,
    private chunk = 25
  ) {}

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
      status: 'queued',
      total: input.orderIds.length,
      processed: 0,
      results: [],
      orderIds: [...input.orderIds],
      createdAt: now.toISOString(),
    };
    this.jobs.set(job.id, job);
    this.byKey.set(keyId, job.id);
    void this.run(job, input.orderIds);
    return { job, created: true };
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  export(): Job[] {
    return [...this.jobs.values()];
  }

  /**
   * Restores saved jobs. A job that was still queued or running when the server stopped is closed
   * and every unprocessed order is reported as interrupted. Its idempotency key is kept, so the same
   * key returns the closed job and the operator must submit again with a new key.
   */
  import(saved: unknown, now = new Date()): void {
    if (!Array.isArray(saved)) throw new Error('invalid_jobs_file');
    this.jobs.clear();
    this.byKey.clear();
    let maxSeq = 0;
    for (const raw of saved as Job[]) {
      const job: Job = { ...raw };
      if (job.status !== 'done') {
        const doneIds = new Set(job.results.map((r) => r.orderId));
        const ids = job.orderIds ?? [];
        for (const orderId of ids) {
          if (!doneIds.has(orderId)) {
            job.results.push({ orderId, status: 'failed', code: 'interrupted', message: 'انقطع التنفيذ بإعادة تشغيل الخادم. أعد الإرسال بمفتاح جديد.' });
          }
        }
        job.processed = job.results.length;
        job.status = 'done';
        job.finishedAt = now.toISOString();
      }
      this.jobs.set(job.id, job);
      this.byKey.set(`${job.actor}|${job.kind}|${job.idempotencyKey}`, job.id);
      const n = Number(job.id.split('-').pop());
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    this.seq = Math.max(this.seq, maxSeq);
  }

  private async run(job: Job, orderIds: string[]): Promise<void> {
    job.status = 'running';
    for (const orderId of orderIds) {
      try {
        job.results.push(this.runOne(job, orderId));
      } catch {
        job.results.push({ orderId, status: 'failed', code: 'internal', message: 'خطأ داخلي أثناء معالجة الطلب.' });
      }
      job.processed += 1;
      if (job.processed % this.chunk === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    }
    job.status = 'done';
    job.finishedAt = new Date().toISOString();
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
