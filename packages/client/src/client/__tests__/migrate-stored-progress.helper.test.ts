import { describe, expect, it } from 'vitest';
import type { MigrateStoredResponse, MigrationStatus } from '@sheavly/protocol/store/store.types';
import { fakeServer } from '../../testing/fake-server.fake.js';
import { clientTimingOutOnPost, MIGRATED_ID, noWait } from '../../testing/migrate-stored.fake.js';
import { migrateStored } from '../migrate-stored.helper.js';

const WRITING: MigrationStatus = { state: 'running', phase: 'writing', done: 1, total: 2 };

/**
 * A server whose migration stays outstanding until `release()`, and whose first status poll is
 * refused, the second says planning and every later one says writing.
 */
function slowMigration(outcome: 'answer' | 'refuse') {
  let release = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    release = resolve;
  });
  let polls = 0;
  const server = fakeServer({
    migrateStoredConversation: async (): Promise<
      MigrateStoredResponse | { refuse: { status: number; code: 'conversation_live' } }
    > => {
      await finished;

      return outcome === 'answer'
        ? { outcome: 'migrated' }
        : { refuse: { status: 409, code: 'conversation_live' } };
    },
    getStoredConversationMigration: () => {
      polls += 1;

      if (polls === 1) return { refuse: { status: 404, code: 'not_found' } };

      return polls === 2 ? { state: 'running', phase: 'planning', done: 0 } : WRITING;
    },
  });

  return { server, release };
}

/** A wait that returns at once, and lets the migration finish at its `releaseAt`th wait. */
function releasingWait(params: { releaseAt: number; release: () => void }) {
  let waits = 0;

  return async () => {
    waits += 1;

    if (waits === params.releaseAt) params.release();

    await Promise.resolve();
  };
}

const pollsOf = (server: ReturnType<typeof fakeServer>) =>
  server.calls.filter(({ name }) => name === 'getStoredConversationMigration').length;
const afterATick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe('migrateStored progress', () => {
  it('tells onProgress each status while the call is out, and ignores a poll that failed', async () => {
    const { server, release } = slowMigration('answer');
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });
    const seen: MigrationStatus[] = [];

    const outcome = await migrateStored({
      client,
      id: MIGRATED_ID,
      onProgress: (status) => seen.push(status),
      wait: releasingWait({ releaseAt: 4, release }),
    });

    expect(outcome).toEqual({ outcome: 'migrated' });
    expect(seen.slice(0, 2)).toEqual([{ state: 'running', phase: 'planning', done: 0 }, WRITING]);
  });

  it('stops polling once the call has answered', async () => {
    const { server, release } = slowMigration('answer');
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });

    await migrateStored({
      client,
      id: MIGRATED_ID,
      onProgress: () => undefined,
      wait: releasingWait({ releaseAt: 3, release }),
    });

    const settled = pollsOf(server);

    await afterATick();

    expect(pollsOf(server)).toBe(settled);
  });

  it('stops polling when the call failed, and still fails with the refusal', async () => {
    const { server, release } = slowMigration('refuse');
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });

    await expect(
      migrateStored({
        client,
        id: MIGRATED_ID,
        onProgress: () => undefined,
        wait: releasingWait({ releaseAt: 3, release }),
      }),
    ).rejects.toMatchObject({ name: 'RefusedError', code: 'conversation_live' });

    const settled = pollsOf(server);

    await afterATick();

    expect(pollsOf(server)).toBe(settled);
  });

  it('keeps the result when onProgress throws, and does not poll again', async () => {
    const { server, release } = slowMigration('answer');
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });
    let told = 0;

    const outcome = await migrateStored({
      client,
      id: MIGRATED_ID,
      onProgress: () => {
        told += 1;
        release();

        throw new TypeError('listener broke');
      },
      wait: noWait,
    });

    await afterATick();

    expect(outcome).toEqual({ outcome: 'migrated' });
    expect(told).toBe(1);
    expect(pollsOf(server)).toBe(2);
  });

  it('polls nothing when no one listens', async () => {
    const server = fakeServer({ migrateStoredConversation: () => ({ outcome: 'migrated' }) });
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });

    await migrateStored({ client, id: MIGRATED_ID });

    expect(pollsOf(server)).toBe(0);
  });
});
