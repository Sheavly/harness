import { describe, expect, it } from 'vitest';
import type {
  ChannelEntry,
  ChannelLimits,
  ChannelReplacement,
  ConversationStore,
} from '@sheavly/core/store/store.types';
import { MAX_CHANNEL_ENTRY_CHARS } from '@sheavly/protocol/channel/channel.constants';
import { describeUnreadableRecord } from './channel-unreadable-contract.fake.js';
import {
  OPENED,
  UPDATED,
  UPDATED_AGAIN,
  appendAll,
  cursorsOf,
  entryOf,
  first,
  lineBytes,
  past,
  second,
} from './channel-entries.fake.js';

/** Test-only: a new log's entries, as a migration hands them, one at a time. */
async function* streamOf(entries: readonly ChannelEntry[]): AsyncGenerator<ChannelEntry> {
  yield* entries;
}

/** Test-only: every entry `entries` yields, in order. */
export async function collectEntries(
  entries: AsyncIterable<ChannelEntry>,
): Promise<ChannelEntry[]> {
  const all: ChannelEntry[] = [];

  for await (const entry of entries) all.push(entry);

  return all;
}

/** Test-only: the whole replacement of one channel: its name and the entries of its new log. */
const replacementOf = (params: {
  channel: string;
  entries: readonly ChannelEntry[];
}): ChannelReplacement => ({ channel: params.channel, entries: streamOf(params.entries) });

/** Test-only: every entry `channel` of `conversation` reads back, whole. */
async function entriesOf(params: {
  store: ConversationStore;
  channel?: string;
  conversation?: typeof first;
}): Promise<ChannelEntry[]> {
  const { store, channel = 'main', conversation = first } = params;

  return collectEntries(store.channel({ id: conversation, channel }).read());
}

/** Test-only: the entries of `channel`'s original log, as `readOriginal` gives them. */
async function originalOf(params: {
  store: ConversationStore;
  channel?: string;
  conversation?: typeof first;
}): Promise<ChannelEntry[]> {
  const { store, channel = 'main', conversation = first } = params;

  return collectEntries(store.migrateChannels(conversation).readOriginal(channel));
}

/** Test-only: the channel `main` as it was before: open, with two entries after it. */
export const oldLog = (): ChannelEntry[] => [OPENED, UPDATED, UPDATED_AGAIN];
/** Test-only: the log that takes its place: shorter, and marked as another form. */
const newLog = (): ChannelEntry[] => [
  { ...OPENED, format: 'items' },
  { ...UPDATED, format: 'items' },
];
/** Test-only: a second channel, which a replacement of `main` leaves as it is. */
const SIDE_OPENED = entryOf({ type: 'opened', cursor: 's0', channel: 't1' });

/**
 * Test-only: what every store's `ChannelMigrations` must do, whatever it keeps a conversation in.
 * `make` returns a store with nothing in it that holds a conversation's channels to `limits`
 * (none when it is empty). The cut-short states of a file are the file store's own tests.
 */
export function describeChannelMigrations(params: {
  name: string;
  make: (limits: Partial<ChannelLimits>) => ConversationStore;
}) {
  const { name, make } = params;
  const OLD_LOG = oldLog();
  const NEW_LOG = newLog();
  const replaceMainWithNew = async (store: ConversationStore) =>
    store.migrateChannels(first).replace({
      channels: [replacementOf({ channel: 'main', entries: NEW_LOG })],
    });
  const stored = async (limits: Partial<ChannelLimits> = {}) => {
    const store = make(limits);

    await appendAll({ store, entries: [...OLD_LOG, SIDE_OPENED] });

    return store;
  };

  describeUnreadableRecord({ name, make: () => make({}) });

  describe(`${name} as ChannelMigrations`, () => {
    it('replaces a log, leaves the other channels alone, and appends go on from the new one', async () => {
      const store = await stored();
      const log = store.channel({ id: first, channel: 'main' });

      await replaceMainWithNew(store);

      expect(await entriesOf({ store })).toEqual(NEW_LOG);
      expect(await log.head()).toMatchObject({ count: 2, newest: { cursor: 's1' } });
      expect(await cursorsOf({ store, from: { tail: 1 } })).toEqual(['s1']);
      expect(await cursorsOf({ store, channel: 't1' })).toEqual(['s0']);

      // The next entry is the new log's next one: s2, and not the old log's s3.
      await expect(log.append(CLOSED_AT_THREE)).rejects.toMatchObject({ reason: 'out_of_order' });
      await log.append(UPDATED_AGAIN);
      await expect(log.append(UPDATED_AGAIN)).rejects.toMatchObject({ reason: 'out_of_order' });
      expect(await cursorsOf({ store })).toEqual(['s0', 's1', 's2']);
    });

    it('keeps the original and reads it back, and it is not a channel', async () => {
      const store = await stored();
      const migrations = store.migrateChannels(first);

      expect(await migrations.originals()).toEqual([]);
      expect(await migrations.unfinished()).toBe(false);
      expect(await migrations.pending()).toEqual([]);

      await replaceMainWithNew(store);

      expect(await migrations.originals()).toEqual(['main']);
      expect(await migrations.unfinished()).toBe(false);
      // A finished replacement's originals are held, but nothing is pending to redo.
      expect(await migrations.pending()).toEqual([]);
      expect(await originalOf({ store })).toEqual(OLD_LOG);
      await expect(originalOf({ store, channel: 't1' })).rejects.toMatchObject({
        name: 'StoreError',
        reason: 'failed',
      });
      expect((await store.channels(first)).toSorted()).toEqual(['main', 't1']);
      expect(await store.migrateChannels(second).originals()).toEqual([]);
    });

    it('replaces several channels at once', async () => {
      const store = await stored();
      const sideNew = [{ ...SIDE_OPENED, format: 'items' }];

      await store.migrateChannels(first).replace({
        channels: [
          replacementOf({ channel: 'main', entries: NEW_LOG }),
          replacementOf({ channel: 't1', entries: sideNew }),
        ],
      });

      expect(await entriesOf({ store })).toEqual(NEW_LOG);
      expect(await entriesOf({ store, channel: 't1' })).toEqual(sideNew);
      expect((await store.migrateChannels(first).originals()).toSorted()).toEqual(['main', 't1']);
    });

    it.each(refusedLogs())(
      'refuses a log with $problem before it changes anything',
      async ({ entries, reason }) => {
        const store = await stored();
        const migrations = store.migrateChannels(first);
        // The first channel is fine: it is not replaced either, since all are replaced or none.
        const channels = [
          replacementOf({ channel: 'main', entries: NEW_LOG }),
          replacementOf({ channel: 't1', entries }),
        ];

        await expect(migrations.replace({ channels })).rejects.toMatchObject({
          name: 'StoreError',
          reason,
        });

        expect(await entriesOf({ store })).toEqual(OLD_LOG);
        expect(await entriesOf({ store, channel: 't1' })).toEqual([SIDE_OPENED]);
        expect(await migrations.originals()).toEqual([]);
        expect(await migrations.unfinished()).toBe(false);
        expect((await store.channels(first)).toSorted()).toEqual(['main', 't1']);
      },
    );

    it('refuses a new log past the size of a channel with quota, and changes nothing', async () => {
      const room = OLD_LOG.reduce((sum, each) => sum + lineBytes(each), 0) + 100;
      const store = await stored({ channelBytes: room });
      const bigger = [OPENED, past({ ...UPDATED, pad: 'x'.repeat(room) })];

      await expect(
        store
          .migrateChannels(first)
          .replace({ channels: [replacementOf({ channel: 'main', entries: bigger })] }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'quota' });
      expect(await entriesOf({ store })).toEqual(OLD_LOG);
      expect(await store.migrateChannels(first).originals()).toEqual([]);
    });

    it('does not count the originals in a limit, and counts the new logs', async () => {
      const store = make({ conversationBytes: lineBytes(OPENED) + lineBytes(UPDATED) + 10 });

      await appendAll({ store, entries: [OPENED, UPDATED] });
      await store.migrateChannels(first).replace({
        channels: [replacementOf({ channel: 'main', entries: [OPENED] })],
      });

      // With the original counted, this would be past the limit.
      const log = store.channel({ id: first, channel: 'main' });

      await log.append(UPDATED);
      await expect(log.append(UPDATED_AGAIN)).rejects.toMatchObject({ reason: 'quota' });
      expect(await cursorsOf({ store })).toEqual(['s0', 's1']);
    });

    it('refuses to replace a log whose original is already kept, and changes nothing', async () => {
      const store = await stored();
      const migrations = store.migrateChannels(first);

      await replaceMainWithNew(store);
      await expect(
        migrations.replace({ channels: [replacementOf({ channel: 'main', entries: OLD_LOG })] }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });

      expect(await entriesOf({ store })).toEqual(NEW_LOG);
      expect(await originalOf({ store })).toEqual(OLD_LOG);
    });

    it('refuses what cannot be replaced: a name that is no channel’s, none, one twice, a channel with no log', async () => {
      const store = await stored();
      const migrations = store.migrateChannels(first);
      const replace = async (channels: ChannelReplacement[]) => migrations.replace({ channels });

      for (const channel of ['../x', 'Main', 'a/b', '']) {
        await expect(replace([replacementOf({ channel, entries: NEW_LOG })])).rejects.toMatchObject(
          { name: 'StoreError' },
        );
        await expect(originalOf({ store, channel })).rejects.toMatchObject({ name: 'StoreError' });
      }

      await expect(replace([])).rejects.toMatchObject({ reason: 'invalid' });
      await expect(
        replace([
          replacementOf({ channel: 'main', entries: NEW_LOG }),
          replacementOf({ channel: 'main', entries: NEW_LOG }),
        ]),
      ).rejects.toMatchObject({ reason: 'invalid' });
      await expect(
        replace([replacementOf({ channel: 'tree', entries: NEW_LOG })]),
      ).rejects.toMatchObject({ reason: 'failed' });

      expect(await entriesOf({ store })).toEqual(OLD_LOG);
      expect(await migrations.originals()).toEqual([]);
    });

    it('keeps one conversation’s originals apart, and deletes them with the conversation', async () => {
      const store = await stored();

      await appendAll({ store, conversation: second, entries: OLD_LOG });
      await replaceMainWithNew(store);
      await store.delete(first);

      expect(await store.migrateChannels(first).originals()).toEqual([]);
      await expect(originalOf({ store })).rejects.toMatchObject({ reason: 'failed' });
      expect(await entriesOf({ store })).toEqual([]);
      expect(await store.channels(first)).toEqual([]);
      expect(await entriesOf({ store, conversation: second })).toEqual(OLD_LOG);

      // The conversation starts again, and can be migrated again.
      await appendAll({ store, entries: OLD_LOG });
      await replaceMainWithNew(store);
      expect(await entriesOf({ store })).toEqual(NEW_LOG);
    });
  });
}

/** The entry that would come next in the old log, and is not the new log's. */
const CLOSED_AT_THREE = entryOf({ type: 'closed', cursor: 's3' });

/** The new logs of `t1` a store refuses, with why. */
function refusedLogs() {
  const tooLong = past({ ...UPDATED, pad: 'x'.repeat(MAX_CHANNEL_ENTRY_CHARS) });
  const side = (type: string, cursor: string) => entryOf({ type, cursor, channel: 't1' });

  return [
    {
      problem: 'a gap',
      entries: [side('opened', 's0'), side('updated', 's2')],
      reason: 'out_of_order',
    },
    { problem: 'no opened entry', entries: [side('updated', 's0')], reason: 'out_of_order' },
    {
      problem: 'a second opened entry',
      entries: [side('opened', 's0'), side('opened', 's1')],
      reason: 'out_of_order',
    },
    {
      problem: 'an entry after closed',
      entries: [side('opened', 's0'), side('closed', 's1'), side('updated', 's2')],
      reason: 'out_of_order',
    },
    { problem: 'another channel’s entry', entries: [OPENED], reason: 'out_of_order' },
    { problem: 'an entry over the longest', entries: [SIDE_OPENED, tooLong], reason: 'invalid' },
    { problem: 'no entry', entries: [], reason: 'invalid' },
  ];
}
