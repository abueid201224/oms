import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Reads a JSON snapshot if present on disk; returns null if missing. */
export function readJsonSnapshot<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf8').trim();
  if (!raw) return null;
  return JSON.parse(raw) as T;
}

/**
 * Atomically persists a JSON snapshot via temp-file write + POSIX rename
 * so partial writes never corrupt stored orders, stock, or job state.
 */
export function writeJsonSnapshotAtomic(filePath: string, data: unknown, mode?: number): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data), mode === undefined ? 'utf8' : { encoding: 'utf8', mode });
  renameSync(tmpPath, filePath);
}
