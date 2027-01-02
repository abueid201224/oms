import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DbWriter } from '../db/writer';
import type { OmsRepository, StateSnapshot } from '../db/repository';

/** A repository whose writes can be switched to fail, to check that failures are never reported as success. */
function fakeRepo(failing: { value: boolean }) {
  const saved: unknown[] = [];
  const audited: unknown[] = [];
  const repo = {
    async saveState(state: unknown) {
      if (failing.value) throw new Error('connection lost');
      saved.push(state);
    },
    async appendAudit(entry: unknown) {
      if (failing.value) throw new Error('connection lost');
      audited.push(entry);
    },
  };
  return { repo: repo as unknown as OmsRepository, saved, audited };
}

const state = { skus: [], orders: [], outbox: [], shortages: [], erpSystem: 'x', erpOffline: false, seq: 1 } as unknown as StateSnapshot;

test('flush saves a pending change and resolves only after it is stored', async () => {
  const failing = { value: false };
  const { repo, saved } = fakeRepo(failing);
  const writer = new DbWriter(repo, { delayMs: 10000, onError: () => undefined });
  writer.setUsers([]);
  writer.setJobs([]);
  writer.stateChanged(state);
  await writer.flush();
  assert.equal(saved.length, 1);
});

test('flush rejects when the database write fails, and the change is retried on the next flush', async () => {
  const failing = { value: true };
  const { repo, saved } = fakeRepo(failing);
  const writer = new DbWriter(repo, { delayMs: 10000, onError: () => undefined });
  writer.setUsers([]);
  writer.setJobs([]);
  writer.stateChanged(state);
  await assert.rejects(writer.flush(), /connection lost/);

  failing.value = false;
  await writer.flush();
  assert.equal(saved.length, 1, 'the pending change must be stored once the database recovers');
});

test('flush rejects when an audit row cannot be written', async () => {
  const failing = { value: true };
  const { repo } = fakeRepo(failing);
  const writer = new DbWriter(repo, { delayMs: 10000, onError: () => undefined });
  writer.auditAppended({ seq: 1 } as never);
  await assert.rejects(writer.flush(), /connection lost/);
});
