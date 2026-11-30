import { describe, expect, it } from 'vitest';
import type { ConversationStore, UnreadableRecord } from '@sheavly/core/store/store.types';
import { OPENED, UPDATED, appendAll, entryOf, first, second } from './channel-entries.fake.js';

const SIDE_OPENED = entryOf({ type: 'opened', cursor: 's0', channel: 't1' });
const MAIN_STAT = { channel: 'main', size: 100, mtimeMs: 5 };
const SIDE_STAT = { channel: 't1', size: 40, mtimeMs: 7 };

/**
 * Test-only: what every store keeps of what a migration could not do (`statChannels`, `unreadable`,
 * `noteUnreadable`), whatever it keeps a conversation in. `make` returns a store with nothing in it.
 * What a file store does with a damaged record file is its own tests'.
 */
export function describeUnreadableRecord(params: { name: string; make: () => ConversationStore }) {
  const { name, make } = params;
  const record: UnreadableRecord = { revision: 3, channels: [MAIN_STAT, SIDE_STAT] };
  // A record belongs to a conversation that has channels, as a migration's always does.
  const migrationsOfStored = async () => {
    const store = make();

    await appendAll({ store, entries: [OPENED, SIDE_OPENED] });

    return store.migrateChannels(first);
  };

  describe(`${name} as a keeper of what could not be migrated`, () => {
    it('has no record until one is noted', async () => {
      expect(await (await migrationsOfStored()).unreadable()).toBeUndefined();
    });

    it('gives back the record it was given, with its failure', async () => {
      const migrations = await migrationsOfStored();
      const failed: UnreadableRecord = {
        revision: 4,
        channels: [],
        failure: { reason: 'quota', sizes: [MAIN_STAT] },
      };

      await migrations.noteUnreadable(record);
      expect(await migrations.unreadable()).toEqual(record);

      await migrations.noteUnreadable(failed);
      expect(await migrations.unreadable()).toEqual(failed);
    });

    it('replaces the record each time it is noted', async () => {
      const migrations = await migrationsOfStored();

      await migrations.noteUnreadable(record);
      await migrations.noteUnreadable({ revision: 5, channels: [SIDE_STAT] });

      expect(await migrations.unreadable()).toEqual({ revision: 5, channels: [SIDE_STAT] });
    });

    it('removes the record when it is given an empty one', async () => {
      const migrations = await migrationsOfStored();

      await migrations.noteUnreadable(record);
      await migrations.noteUnreadable({ revision: 3, channels: [] });

      expect(await migrations.unreadable()).toBeUndefined();
    });

    it('keeps a record for its own conversation, and drops it with the conversation', async () => {
      const store = make();

      await appendAll({ store, entries: [OPENED] });
      await store.migrateChannels(first).noteUnreadable(record);

      expect(await store.migrateChannels(second).unreadable()).toBeUndefined();

      await store.delete(first);

      expect(await store.migrateChannels(first).unreadable()).toBeUndefined();
    });

    it('stats every channel, and a channel’s stat changes when it is appended to', async () => {
      const store = make();
      const migrations = store.migrateChannels(first);

      expect(await migrations.statChannels()).toEqual([]);

      await appendAll({ store, entries: [OPENED, SIDE_OPENED] });

      const before = await migrations.statChannels();
      const statOf = (stats: typeof before, channel: string) =>
        stats.find((each) => each.channel === channel);

      expect(before.map((each) => each.channel).toSorted()).toEqual(['main', 't1']);
      expect(await migrations.statChannels()).toEqual(before);

      await appendAll({ store, entries: [UPDATED] });

      const after = await migrations.statChannels();

      expect(statOf(after, 'main')?.size).toBeGreaterThan(statOf(before, 'main')?.size ?? 0);
      expect(statOf(after, 'main')?.mtimeMs).not.toBe(statOf(before, 'main')?.mtimeMs);
      expect(statOf(after, 't1')).toEqual(statOf(before, 't1'));
      expect(await store.migrateChannels(second).statChannels()).toEqual([]);
    });
  });
}
