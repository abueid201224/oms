import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type AuditOutcome = 'ok' | 'denied' | 'failed';

export interface AuditInput {
  actor: string;
  role: string;
  action: string;
  target: string;
  outcome: AuditOutcome;
  ip: string;
  /** Only identifiers and codes. Never passwords, tokens, customer names or phone numbers. */
  detail?: Record<string, string | number | boolean>;
}

export interface AuditEntry extends AuditInput {
  seq: number;
  at: string;
  detail: Record<string, string | number | boolean>;
  prevHash: string;
  hash: string;
}

export const GENESIS_HASH = '0'.repeat(64);

/** JSON with object keys sorted at every level, so hashing is independent of key order. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function hashEntry(body: Omit<AuditEntry, 'hash'>): string {
  return createHash('sha256').update(stableStringify(body)).digest('hex');
}

/**
 * Append-only, hash-chained audit log.
 * Each entry commits to the previous hash, so editing, deleting or reordering any stored line breaks verify().
 * Chain integrity does not stop someone with file access from rewriting the whole chain; anchor the latest hash
 * externally (for example, in a separate system) to detect that.
 */
export class AuditLog {
  private entries: AuditEntry[] = [];

  constructor(
    private readonly file?: string,
    private readonly now: () => Date = () => new Date(),
    /** Receives each new entry after it is stored in memory and, when set, in the file. Used to mirror to the database. */
    private readonly onAppend?: (entry: AuditEntry) => void,
    /** Database mode: the chain restored from the database. Takes precedence over the file. */
    seed?: AuditEntry[]
  ) {
    if (seed) {
      this.entries = [...seed];
    } else if (file && existsSync(file)) {
      const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim().length > 0);
      this.entries = lines.map((l) => JSON.parse(l) as AuditEntry);
    } else if (file) {
      mkdirSync(dirname(file), { recursive: true });
    }
  }

  append(input: AuditInput): AuditEntry {
    const prev = this.entries[this.entries.length - 1];
    const body: Omit<AuditEntry, 'hash'> = {
      ...input,
      detail: input.detail ?? {},
      seq: this.entries.length + 1,
      at: this.now().toISOString(),
      prevHash: prev ? prev.hash : GENESIS_HASH,
    };
    const entry: AuditEntry = { ...body, hash: hashEntry(body) };
    this.entries.push(entry);
    if (this.file) appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    this.onAppend?.(entry);
    return entry;
  }

  list(limit = 200): AuditEntry[] {
    return this.entries.slice(-limit).reverse();
  }

  count(): number {
    return this.entries.length;
  }

  /** Recomputes every hash and link. Returns the first broken sequence number, if any. */
  verify(): { ok: boolean; count: number; brokenAt?: number } {
    let prevHash = GENESIS_HASH;
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      const { hash, ...body } = entry;
      if (body.seq !== i + 1 || body.prevHash !== prevHash || hashEntry(body) !== hash) {
        return { ok: false, count: this.entries.length, brokenAt: entry.seq };
      }
      prevHash = hash;
    }
    return { ok: true, count: this.entries.length };
  }

  /** Test helper: direct access so tests can simulate tampering. */
  rawEntries(): AuditEntry[] {
    return this.entries;
  }
}

