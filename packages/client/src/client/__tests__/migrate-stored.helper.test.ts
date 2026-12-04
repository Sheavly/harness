import { describe, expect, it } from 'vitest';
import { fakeServer } from '../../testing/fake-server.fake.js';
import { clientTimingOutOnPost, MIGRATED_ID, noWait } from '../../testing/migrate-stored.fake.js';
import { MIGRATE_RESEND_PAUSE_MS } from '../migrate-stored.constants.js';
import { migrateStored } from '../migrate-stored.helper.js';

const migrated = () => fakeServer({ migrateStoredConversation: () => ({ outcome: 'migrated' }) });
const answering = (outcome: 'has_channels' | 'nothing_to_migrate' | 'failed') =>
  fakeServer({ migrateStoredConversation: () => ({ outcome }) });

describe('migrateStored', () => {
  it('sends POST /stored-conversations/{id}/migrate and returns the outcome', async () => {
    const server = migrated();
    const { client } = clientTimingOutOnPost({ server, timeouts: 0 });

    await expect(migrateStored({ client, id: MIGRATED_ID })).resolves.toEqual({
      outcome: 'migrated',
    });

    expect(server.calls).toEqual([
      { name: 'migrateStoredConversation', call: { params: { id: MIGRATED_ID }, body: undefined } },
    ]);
  });

  it('re-sends the call when the fetch gives up on headers, and returns the answer of the re-send', async () => {
    const { client, posts } = clientTimingOutOnPost({ server: migrated(), timeouts: 2 });

    await expect(migrateStored({ client, id: MIGRATED_ID, wait: noWait })).resolves.toEqual({
      outcome: 'migrated',
    });

    expect(posts()).toBe(3);
  });

  it('fails with a typed error carrying the fetch failure once the deadline has passed', async () => {
    const { client, posts } = clientTimingOutOnPost({ server: migrated(), timeouts: Infinity });
    let time = 0;
    const now = () => {
      const read = time;

      time += 100_000;

      return read;
    };

    await expect(
      migrateStored({ client, id: MIGRATED_ID, deadlineMs: 250_000, now, wait: noWait }),
    ).rejects.toMatchObject({
      name: 'MigrationTimeoutError',
      deadlineMs: 250_000,
      cause: { message: 'fetch failed' },
    });

    expect(posts()).toBe(3);
  });

  it('reports has_channels after a timed-out call as migrated by it, flagged afterTimeout', async () => {
    const { client } = clientTimingOutOnPost({ server: answering('has_channels'), timeouts: 1 });

    await expect(migrateStored({ client, id: MIGRATED_ID, wait: noWait })).resolves.toEqual({
      outcome: 'migrated',
      afterTimeout: true,
    });
  });

  it('reports has_channels of a first call as it is', async () => {
    const { client } = clientTimingOutOnPost({ server: answering('has_channels'), timeouts: 0 });

    await expect(migrateStored({ client, id: MIGRATED_ID })).resolves.toEqual({
      outcome: 'has_channels',
    });
  });

  it.each(['nothing_to_migrate', 'failed'] as const)(
    'passes %s after a timed-out call through unchanged',
    async (outcome) => {
      const { client } = clientTimingOutOnPost({ server: answering(outcome), timeouts: 1 });

      await expect(migrateStored({ client, id: MIGRATED_ID, wait: noWait })).resolves.toEqual({
        outcome,
      });
    },
  );

  it('passes migrated after a timed-out call through without the flag', async () => {
    const { client } = clientTimingOutOnPost({ server: migrated(), timeouts: 1 });

    await expect(migrateStored({ client, id: MIGRATED_ID, wait: noWait })).resolves.toEqual({
      outcome: 'migrated',
    });
  });

  it('pauses before each re-send, so a fetch that fails at once is sent a bounded number of times', async () => {
    const { client, posts } = clientTimingOutOnPost({ server: migrated(), timeouts: Infinity });
    const deadlineMs = 10_000;
    const pauses: number[] = [];
    let time = 0;
    // Each read costs 1 ms, so a loop that never pauses still reaches the deadline.
    const now = () => (time += 1);
    const wait = ({ ms }: { ms: number }) => {
      pauses.push(ms);
      time += ms;

      return Promise.resolve();
    };

    await expect(
      migrateStored({ client, id: MIGRATED_ID, deadlineMs, now, wait }),
    ).rejects.toMatchObject({
      name: 'MigrationTimeoutError',
      cause: { message: 'fetch failed' },
    });

    expect(pauses.every((ms) => ms === MIGRATE_RESEND_PAUSE_MS)).toBe(true);
    expect(pauses.length).toBeGreaterThan(0);
    expect(posts()).toBe(pauses.length + 1);
    expect(posts()).toBeLessThanOrEqual(deadlineMs / MIGRATE_RESEND_PAUSE_MS + 1);
  });

  it('propagates a refusal as the client types it, without re-sending', async () => {
    const server = fakeServer({
      migrateStoredConversation: () => ({
        refuse: { status: 409, code: 'conversation_live', message: 'close it first' },
      }),
    });
    const { client, posts } = clientTimingOutOnPost({ server, timeouts: 0 });

    await expect(migrateStored({ client, id: MIGRATED_ID })).rejects.toMatchObject({
      name: 'RefusedError',
      status: 409,
      code: 'conversation_live',
    });

    expect(posts()).toBe(1);
  });
});
