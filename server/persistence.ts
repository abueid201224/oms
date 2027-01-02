import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Returns null when the file does not exist yet. A corrupt file throws, so the server refuses to start on bad data. */
export function readJsonFile<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Writes to a temporary file and renames it, so a crash mid-write never leaves a half-written file. */
export function writeJsonFileAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, path);
}

/**
 * Coalesces many changes into one save. Each save reads the current state, so a scheduled save
 * always writes the latest data. flush() saves immediately, for shutdown.
 */
export function createDebouncedSaver(save: () => void, delayMs = 250) {
  let timer: NodeJS.Timeout | null = null;
  const run = () => {
    try {
      save();
    } catch (err) {
      console.error('[persist] save failed:', (err as Error).message);
    }
  };
  return {
    schedule(): void {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    },
    flush(): void {
      if (timer) clearTimeout(timer);
      timer = null;
      run();
    },
  };
}
