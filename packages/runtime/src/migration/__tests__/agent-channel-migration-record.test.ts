import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore, UnreadableRecord } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import {
  brokenAgain,
  flakyAgentLog,
  put,
  putTreeAndCommand,
  unreadableWhileFailing,
  withBrokenChannel,
} from '../../testing/damaged-channels.fake.js';
import {
  earlierConversation,
  logIn,
  storedState,
} from '../../testing/earlier-conversation.fake.js';
import {
  countingStore,
  cutShortStore,
  refusingStore,
  withMigrations,
} from '../../testing/flaky-migration.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';
import { MAX_FAILURE_REASON_CHARS, UNREADABLE_RECORD_REVISION } from '../migration.constants.js';

const id = conversationId;

type MigrationStore = Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;

const run = async (store: MigrationStore) => new AgentChannelMigration({ store, id }).run();

/** `store`, counting the records it is asked to keep and the times it is asked what is kept. */
function watched(store: MigrationStore) {
  const notes: UnreadableRecord[] = [];
  const calls = { unreadable: 0, stats: 0 };
  const watchedStore: MigrationStore = {
    channel: (each) => store.channel(each),
    channels: (conversation) => store.channels(conversation),
    migrateChannels: (conversation) => {
      const real = store.migrateChannels(conversation);

      return withMigrations({
        real,
        changed: {
          statChannels: () => {
            calls.stats += 1;

            return real.statChannels();
          },
          unreadable: () => {
            calls.unreadable += 1;

            return real.unreadable();
          },
          noteUnreadable: (record) => {
            notes.push(record);

            return real.noteUnreadable(record);
          },
        },
      });
    },
  };

  return { notes, calls, store: watchedStore };
}

const namesOf = (record: UnreadableRecord | undefined) =>
  record?.channels.map(({ channel }) => channel);

describe('a channel that cannot be read, found once', () => {
  it('is read once: the next run reads nothing of it but its first entry, and says it is known', async () => {
    const world = await withBrokenChannel();
    const first = countingStore({ store: world.store });
    const second = countingStore({ store: world.store });

    const found = await run(first);
    const again = await run(second);

    expect(found.unreadable.map(({ reason }) => reason)).toEqual([
      'not_numbered',
      'parent_unreadable',
    ]);
    expect(found.skipped).toEqual([]);
    // The profile reads its first entry, and the dry pass reads it again, to its end.
    expect(first.counts.reads['broken-1']).toBe(2);
    expect(again.unreadable.map(({ reason }) => reason)).toEqual([
      'known_unreadable',
      'parent_unreadable',
    ]);
    expect(again.skipped).toEqual(['broken-1']);
    expect(second.counts.reads['broken-1']).toBe(1);
    expect(second.counts.pulled['broken-1']).toBe(1);
  });

  it('is read again once it changed, and kept as it is found now', async () => {
    const world = await withBrokenChannel();

    await run(world.store);
    await world.store.channel({ id, channel: 'broken-1' }).append(brokenAgain());

    const counted = countingStore({ store: world.store });
    const result = await run(counted);
    const migrations = world.store.migrateChannels(id);
    const kept = await migrations.unreadable();
    const stats = await migrations.statChannels();

    expect(result.skipped).toEqual([]);
    expect(result.unreadable[0]).toEqual({ channel: 'broken-1', reason: 'not_numbered' });
    expect(counted.counts.reads['broken-1']).toBe(2);
    expect(kept?.channels).toEqual(stats.filter(({ channel }) => channel === 'broken-1'));
    expect((await run(countingStore({ store: world.store }))).skipped).toEqual(['broken-1']);
  });

  it('keeps its descendants in the earlier form, run after run', async () => {
    const world = await withBrokenChannel();

    await run(world.store);

    const settled = await storedState({ store: world.store });
    const again = await run(world.store);

    expect(again.unreadable.map(({ reason }) => reason)).toEqual([
      'known_unreadable',
      'parent_unreadable',
    ]);
    expect(again.migrated).toEqual([]);
    expect(
      logIn({ state: await storedState({ store: world.store }), channel: 'orphan-1' }),
    ).toEqual(logIn({ state: settled, channel: 'orphan-1' }));
  });

  it('is migrated when it reads again after a write, and then the record is dropped', async () => {
    const world = await earlierConversation();

    await put({ store: world.store, channel: 'flaky-1', entries: flakyAgentLog().stored });

    const flaky = unreadableWhileFailing({ store: world.store, channel: 'flaky-1' });
    const found = await run(flaky);

    expect(found.unreadable).toEqual([{ channel: 'flaky-1', reason: 'store_read' }]);
    expect(namesOf(await world.store.migrateChannels(id).unreadable())).toEqual(['flaky-1']);

    // Mended, but not written since: the record is trusted, so it is not read.
    flaky.state.failing = false;
    expect((await run(flaky)).skipped).toEqual(['flaky-1']);

    await world.store.channel({ id, channel: 'flaky-1' }).append(flakyAgentLog().later);

    const mended = await run(flaky);

    expect(mended.migrated).toContain('flaky-1');
    expect(mended.skipped).toEqual([]);
    expect(await world.store.migrateChannels(id).unreadable()).toBeUndefined();
  });
});

describe('the record of what could not be read', () => {
  it('is not written again by a run that finds what it holds', async () => {
    const world = await withBrokenChannel();
    const first = watched(world.store);
    const second = watched(world.store);

    await run(first.store);
    await run(second.store);

    expect(first.notes).toHaveLength(1);
    expect(second.notes).toEqual([]);
  });

  it('is removed by a run with no unreadable candidate, and not made when there is none to make', async () => {
    const world = await earlierConversation();
    const stale = { channel: world.channels.reader, size: 1, mtimeMs: 1 };

    await world.store
      .migrateChannels(id)
      .noteUnreadable({ revision: UNREADABLE_RECORD_REVISION, channels: [stale] });

    const removing = watched(world.store);

    await run(removing.store);

    expect(removing.notes).toEqual([{ revision: UNREADABLE_RECORD_REVISION, channels: [] }]);
    expect(await world.store.migrateChannels(id).unreadable()).toBeUndefined();

    const making = watched(world.store);

    await run(making.store);
    expect(making.notes).toEqual([]);
  });

  it('is never used by a run that finishes an earlier one, which reads its originals', async () => {
    const world = await withBrokenChannel();
    const cut = cutShortStore({ store: world.store });

    // The run that is cut short records the broken channel before its replacement fails.
    await expect(run(cut)).rejects.toMatchObject({ reason: 'failed' });
    expect(namesOf(await world.store.migrateChannels(id).unreadable())).toEqual(['broken-1']);
    expect(await cut.migrateChannels(id).pending()).not.toEqual([]);

    const watching = watched(cut);
    const redone = await run(watching.store);

    expect(redone.redone).toBe(true);
    expect(redone.skipped).toEqual([]);
    expect(watching.calls.stats).toBe(0);
    // Read once, after the replacement, to remove what the cut-short run kept.
    expect(watching.calls.unreadable).toBe(1);
    expect(watching.notes).toEqual([{ revision: UNREADABLE_RECORD_REVISION, channels: [] }]);
    expect(await cut.migrateChannels(id).unreadable()).toBeUndefined();
  });

  it('is not asked for by a conversation with no agent channel to migrate', async () => {
    const store = new MemoryConversationStore();

    await putTreeAndCommand(store);

    const watching = watched(store);

    await run(watching.store);

    expect(watching.calls).toEqual({ unreadable: 0, stats: 0 });
    expect(watching.notes).toEqual([]);
  });
});

describe('a migration that failed as a whole', () => {
  /** The conversation, a run that is refused, and the failure recorded as the host records it. */
  async function failedOnce() {
    const world = await withBrokenChannel();
    const refused = refusingStore({
      store: world.store,
      error: new StoreError({ reason: 'quota', message: 'A new log is past its size' }),
    });

    await expect(run(refused)).rejects.toMatchObject({ reason: 'quota' });
    await new AgentChannelMigration({ store: refused, id }).keepFailure('quota');

    return world;
  }

  it('is not tried again while no channel changed, and nothing is read but first entries', async () => {
    const world = await failedOnce();
    const before = await storedState({ store: world.store });
    const counted = countingStore({ store: world.store });
    const again = await run(counted);

    expect(again).toMatchObject({ skippedAfterFailure: true, migrated: [], unreadable: [] });
    expect(counted.counts.replaced).toBe(0);
    expect(Object.values(counted.counts.pulled).every((pulled) => pulled === 1)).toBe(true);
    expect(await storedState({ store: world.store })).toEqual(before);
    expect((await world.store.migrateChannels(id).unreadable())?.failure?.reason).toBe('quota');
  });

  it('keeps only the node channels’ stats in the failure', async () => {
    const world = await failedOnce();
    const failure = (await world.store.migrateChannels(id).unreadable())?.failure;
    const channels = failure?.sizes.map(({ channel }) => channel) ?? [];

    expect(channels).toContain('broken-1');
    expect(channels).not.toContain('tree');
    expect(channels).not.toContain('usage');
  });

  it('is tried again when a channel changed, and the failure is cleared by a run that succeeds', async () => {
    const world = await failedOnce();

    await world.store.channel({ id, channel: 'broken-1' }).append(brokenAgain());

    const retried = await run(world.store);

    expect(retried.skippedAfterFailure).toBe(false);
    expect(retried.migrated).toHaveLength(3);

    const kept = await world.store.migrateChannels(id).unreadable();

    expect(kept?.failure).toBeUndefined();
    expect(namesOf(kept)).toEqual(['broken-1']);
  });

  it('is cleared by a redo that succeeds, whatever changed in the store meanwhile', async () => {
    const world = await withBrokenChannel();
    const cut = cutShortStore({ store: world.store });

    await expect(run(cut)).rejects.toMatchObject({ reason: 'failed' });
    await new AgentChannelMigration({ store: cut, id }).keepFailure('failed');
    expect((await cut.migrateChannels(id).unreadable())?.failure?.reason).toBe('failed');

    await world.store.channel({ id, channel: 'broken-1' }).append(brokenAgain());

    const redone = await run(cut);

    expect(redone).toMatchObject({ redone: true, skippedAfterFailure: false });
    expect(await cut.migrateChannels(id).unreadable()).toBeUndefined();
  });

  it('does not reject when the failure cannot be kept', async () => {
    const world = await withBrokenChannel();
    const store: MigrationStore = {
      channel: (each) => world.store.channel(each),
      channels: (conversation) => world.store.channels(conversation),
      migrateChannels: (conversation) =>
        withMigrations({
          real: world.store.migrateChannels(conversation),
          changed: {
            statChannels: () =>
              Promise.reject(new StoreError({ reason: 'failed', message: 'down' })),
          },
        }),
    };

    await expect(
      new AgentChannelMigration({ store, id }).keepFailure('failed'),
    ).resolves.toBeUndefined();
    expect(await world.store.migrateChannels(id).unreadable()).toBeUndefined();
  });

  it('keeps no more of a long reason than a store accepts', async () => {
    const world = await withBrokenChannel();

    await new AgentChannelMigration({ store: world.store, id }).keepFailure('x'.repeat(1000));

    const failure = (await world.store.migrateChannels(id).unreadable())?.failure;

    expect(failure?.reason).toHaveLength(MAX_FAILURE_REASON_CHARS);
  });
});
