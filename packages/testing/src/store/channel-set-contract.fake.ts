import { describe, expect, it } from 'vitest';
import type {
  ChannelEntry,
  ChannelLimits,
  ConversationStore,
  NewChannel,
} from '@sheavly/core/store/store.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import {
  OPENED,
  UPDATED,
  UPDATED_AGAIN,
  cursorsOf,
  entryOf,
  first,
  lineBytes,
  second,
} from './channel-entries.fake.js';
import { indexOf } from './store-contract.fake.js';

/** Test-only: a conversation the store was never told of. */
const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000a9');

/** Test-only: a channel's entries, handed over one at a time as a transform gives them. */
async function* streamOf(entries: readonly ChannelEntry[]): AsyncGenerator<ChannelEntry> {
  yield* entries;
}

/** Test-only: the channel `channel` of a new set, with `entries` as its whole log. */
export const newChannel = (params: {
  channel: string;
  entries: readonly ChannelEntry[];
}): NewChannel => ({ channel: params.channel, entries: streamOf(params.entries) });

/** Test-only: a log that opens and goes on for `count` entries in all, as the node `channel`. */
export function logOf(params: { channel: string; count: number }): ChannelEntry[] {
  const { channel, count } = params;

  return Array.from({ length: count }, (_, index) =>
    entryOf({ channel, cursor: `s${String(index)}`, type: index === 0 ? 'opened' : 'updated' }),
  );
}

/** Test-only: asks `store` for a set whose `main` is longer than the usual one, to see it is not made. */
export async function createLongerMain(store: ConversationStore): Promise<{ created: boolean }> {
  return store.createChannels({
    id: first,
    channels: [newChannel({ channel: 'main', entries: logOf({ channel: 'main', count: 9 }) })],
  });
}

/** Test-only: logs a store must refuse whole, and why: a gap, no `opened` entry, no entry. */
export const badLogs = () => [
  { problem: 'a gap', entries: [OPENED, UPDATED_AGAIN], reason: 'out_of_order' },
  { problem: 'no opened entry', entries: [UPDATED], reason: 'out_of_order' },
  { problem: 'no entry', entries: [], reason: 'invalid' },
];

/** Test-only: an empty store from `make` that holds conversation `first` and its limits. */
export async function storeWithIndex(params: {
  make: (limits: Partial<ChannelLimits>) => ConversationStore;
  limits: Partial<ChannelLimits>;
}): Promise<ConversationStore> {
  const store = params.make(params.limits);

  await store.writeIndex(indexOf(first, 10));

  return store;
}

const MAIN = (): ChannelEntry[] => [OPENED, UPDATED, UPDATED_AGAIN];
const SIDE = (): ChannelEntry[] => logOf({ channel: 't1', count: 2 });

/** Test-only: every entry `channel` of `conversation` holds, whole. */
async function held(params: {
  store: ConversationStore;
  channel: string;
  conversation?: typeof first;
}): Promise<ChannelEntry[]> {
  const { store, channel, conversation = first } = params;
  const all: ChannelEntry[] = [];

  for await (const entry of store.channel({ id: conversation, channel }).read()) all.push(entry);

  return all;
}

/**
 * Test-only: what every store's `createChannels` must do, whatever it keeps a conversation in.
 * `make` returns a store with nothing in it that holds a conversation's channels to `limits` (none
 * when empty). What only a file has (a stray staging folder, modes, a cut-short write) is the file
 * store's own tests.
 */
export function describeChannelSets(params: {
  name: string;
  make: (limits: Partial<ChannelLimits>) => ConversationStore;
}) {
  const { name, make } = params;
  const kept = async (limits: Partial<ChannelLimits> = {}) => storeWithIndex({ make, limits });
  const createBoth = async (store: ConversationStore) =>
    store.createChannels({
      id: first,
      channels: [
        newChannel({ channel: 'main', entries: MAIN() }),
        newChannel({ channel: 't1', entries: SIDE() }),
      ],
    });

  describe(`${name} as createChannels`, () => {
    it('creates every channel at once, and they read back as given', async () => {
      const store = await kept();

      expect(await store.channels(first)).toEqual([]);
      expect(await createBoth(store)).toEqual({ created: true });

      expect((await store.channels(first)).toSorted()).toEqual(['main', 't1']);
      expect(await held({ store, channel: 'main' })).toEqual(MAIN());
      expect(await held({ store, channel: 't1' })).toEqual(SIDE());
      expect(await store.channel({ id: first, channel: 'main' }).head()).toMatchObject({
        count: 3,
        newest: { cursor: 's2' },
      });
      expect(await cursorsOf({ store, from: { tail: 1 } })).toEqual(['s2']);
    });

    it('does not mind the order of the channels', async () => {
      const store = await kept();

      await store.createChannels({
        id: first,
        channels: [
          newChannel({ channel: 't1', entries: SIDE() }),
          newChannel({ channel: 'main', entries: MAIN() }),
        ],
      });

      expect(await held({ store, channel: 'main' })).toEqual(MAIN());
      expect(await held({ store, channel: 't1' })).toEqual(SIDE());
    });

    it('answers that the channels are present on a second call, and changes nothing', async () => {
      const store = await kept();

      await createBoth(store);

      expect(await createLongerMain(store)).toEqual({ created: false });
      expect((await store.channels(first)).toSorted()).toEqual(['main', 't1']);
      expect(await held({ store, channel: 'main' })).toEqual(MAIN());
    });

    it('leaves a conversation that already has channels as it is', async () => {
      const store = await kept();

      await store.channel({ id: first, channel: 'main' }).append(OPENED);

      const result = await store.createChannels({
        id: first,
        channels: [newChannel({ channel: 't1', entries: SIDE() })],
      });

      expect(result).toEqual({ created: false });
      expect(await store.channels(first)).toEqual(['main']);
    });

    it('reads and appends after it as a conversation that had none and now has some', async () => {
      const store = await kept();
      const log = store.channel({ id: first, channel: 'main' });

      // Looked at while it had nothing: what was learned must not outlive the creation.
      expect(await log.head()).toEqual({ count: 0, newest: undefined });
      await createBoth(store);
      expect(await log.head()).toMatchObject({ count: 3, newest: { cursor: 's2' } });
      await expect(log.append(OPENED)).rejects.toMatchObject({ reason: 'out_of_order' });
      await log.append(entryOf({ type: 'updated', cursor: 's3' }));
      expect(await cursorsOf({ store })).toEqual(['s0', 's1', 's2', 's3']);
    });

    it('creates nothing when a log fails, and the set can be created after', async () => {
      const store = await kept();
      const broken = (async function* (): AsyncGenerator<ChannelEntry> {
        yield* SIDE().slice(0, 1);
        await Promise.resolve();
        throw new Error('the transform failed');
      })();

      await expect(
        store.createChannels({
          id: first,
          channels: [
            newChannel({ channel: 'main', entries: MAIN() }),
            { channel: 't1', entries: broken },
          ],
        }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });

      expect(await store.channels(first)).toEqual([]);
      expect(await createBoth(store)).toEqual({ created: true });
    });

    it.each(badLogs())('creates nothing for a log with $problem', async ({ entries, reason }) => {
      const store = await kept();

      await expect(
        store.createChannels({
          id: first,
          channels: [
            newChannel({ channel: 't1', entries: SIDE() }),
            newChannel({ channel: 'main', entries }),
          ],
        }),
      ).rejects.toMatchObject({ name: 'StoreError', reason });
      expect(await store.channels(first)).toEqual([]);
    });

    it('refuses a log past the size of a channel with quota, and creates nothing', async () => {
      const store = await kept({
        channelBytes: MAIN().reduce((sum, e) => sum + lineBytes(e), 0) - 1,
      });

      await expect(createBoth(store)).rejects.toMatchObject({ reason: 'quota' });
      expect(await store.channels(first)).toEqual([]);
    });

    it('refuses a set past the size of the conversation, or its channel count, with quota', async () => {
      const room = [...MAIN(), ...SIDE()].reduce((sum, e) => sum + lineBytes(e), 0) - 1;

      for (const limits of [{ conversationBytes: room }, { conversationChannels: 1 }]) {
        const store = await kept(limits);

        await expect(createBoth(store)).rejects.toMatchObject({ reason: 'quota' });
        expect(await store.channels(first)).toEqual([]);
      }
    });

    it('refuses what cannot be a set: none, a name twice, a name that is no channel’s', async () => {
      const store = await kept();
      const create = async (channels: NewChannel[]) =>
        store.createChannels({ id: first, channels });

      await expect(create([])).rejects.toMatchObject({ reason: 'invalid' });
      await expect(
        create([
          newChannel({ channel: 'main', entries: MAIN() }),
          newChannel({ channel: 'main', entries: MAIN() }),
        ]),
      ).rejects.toMatchObject({ reason: 'invalid' });

      for (const channel of ['../x', 'Main', 'a/b', '']) {
        await expect(create([newChannel({ channel, entries: MAIN() })])).rejects.toMatchObject({
          name: 'StoreError',
        });
      }

      expect(await store.channels(first)).toEqual([]);
    });

    it('is not_found for a conversation the store has no index for, and for a deleted one', async () => {
      const store = await kept();
      const create = async (id: typeof first) =>
        store.createChannels({ id, channels: [newChannel({ channel: 'main', entries: MAIN() })] });

      await expect(create(UNKNOWN)).rejects.toMatchObject({ reason: 'not_found' });
      await expect(create(second)).rejects.toMatchObject({ reason: 'not_found' });
      await store.delete(first);
      await expect(create(first)).rejects.toMatchObject({ reason: 'not_found' });
      expect(await store.channels(first)).toEqual([]);
    });
  });
}
