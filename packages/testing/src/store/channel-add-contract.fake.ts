import { describe, expect, it } from 'vitest';
import type {
  ChannelEntry,
  ChannelLimits,
  ConversationStore,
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
} from './channel-entries.fake.js';
import {
  badLogs,
  type describeChannelSets,
  logOf,
  newChannel,
  storeWithIndex,
} from './channel-set-contract.fake.js';
import { indexOf } from './store-contract.fake.js';

/** Test-only: a conversation the store was never told of. */
const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000b9');

const MAIN = (): ChannelEntry[] => [OPENED, UPDATED, UPDATED_AGAIN];
const TREE = (): ChannelEntry[] => logOf({ channel: 'tree', count: 3 });

/**
 * Test-only: what every store's `addChannel` must do, whatever it keeps a conversation in. `make`
 * returns a store with nothing in it that holds a conversation's channels to `limits` (none when
 * empty). What only a file has (the staging folder, a cut-short write) is the file store's own tests.
 */
export function describeChannelAdds(params: Parameters<typeof describeChannelSets>[0]) {
  const { name, make } = params;
  const kept = async (limits: Partial<ChannelLimits> = {}) => {
    const store = await storeWithIndex({ make, limits });

    await store.createChannels({
      id: first,
      channels: [newChannel({ channel: 'main', entries: MAIN() })],
    });

    return store;
  };
  const add = async (params: { store: ConversationStore; entries?: ChannelEntry[] }) =>
    params.store.addChannel({
      id: first,
      channel: newChannel({ channel: 'tree', entries: params.entries ?? TREE() }),
    });

  describe(`${name} as addChannel`, () => {
    it('adds the channel beside the ones it has, and leaves those as they were', async () => {
      const store = await kept();

      expect(await add({ store })).toEqual({ created: true });
      expect((await store.channels(first)).toSorted()).toEqual(['main', 'tree']);
      expect(await cursorsOf({ store, channel: 'tree' })).toEqual(['s0', 's1', 's2']);
      expect(await cursorsOf({ store })).toEqual(['s0', 's1', 's2']);
    });

    it('says the channel is there on a second call, and changes nothing', async () => {
      const store = await kept();

      await add({ store });

      expect(await add({ store, entries: logOf({ channel: 'tree', count: 9 }) })).toEqual({
        created: false,
      });
      expect(await cursorsOf({ store, channel: 'tree' })).toEqual(['s0', 's1', 's2']);
    });

    it('adds to a conversation that has no channel yet', async () => {
      const store = make({});

      await store.writeIndex(indexOf(first, 10));

      expect(await add({ store })).toEqual({ created: true });
      expect(await store.channels(first)).toEqual(['tree']);
    });

    it('reads and appends after it as a channel that had none and now has one', async () => {
      const store = await kept();
      const log = store.channel({ id: first, channel: 'tree' });

      expect(await log.head()).toEqual({ count: 0, newest: undefined });
      await add({ store });
      expect(await log.head()).toMatchObject({ count: 3, newest: { cursor: 's2' } });
      await expect(
        log.append(entryOf({ type: 'opened', cursor: 's0', channel: 'tree' })),
      ).rejects.toMatchObject({ reason: 'out_of_order' });
    });

    it('adds nothing when the log fails, and the channel can be added after', async () => {
      const store = await kept();
      const broken = (async function* (): AsyncGenerator<ChannelEntry> {
        yield* TREE().slice(0, 1);
        await Promise.resolve();
        throw new Error('the builder failed');
      })();

      await expect(
        store.addChannel({ id: first, channel: { channel: 'tree', entries: broken } }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
      expect(await store.channels(first)).toEqual(['main']);
      expect(await add({ store })).toEqual({ created: true });
    });

    it.each(badLogs())('adds nothing for a log with $problem', async ({ entries, reason }) => {
      const store = await kept();

      await expect(add({ store, entries })).rejects.toMatchObject({ name: 'StoreError', reason });
      expect(await store.channels(first)).toEqual(['main']);
    });

    it('refuses with quota a log past the room the other channels leave, or one channel too many', async () => {
      const own = TREE().reduce((sum, entry) => sum + lineBytes(entry), 0);
      const held = MAIN().reduce((sum, entry) => sum + lineBytes(entry), 0);

      for (const limits of [{ conversationBytes: held + own - 1 }, { conversationChannels: 1 }]) {
        const store = await kept(limits);

        await expect(add({ store })).rejects.toMatchObject({ reason: 'quota' });
        expect(await store.channels(first)).toEqual(['main']);
      }
    });

    it('refuses a name that is no channel’s, and a conversation it does not keep', async () => {
      const store = await kept();

      for (const channel of ['../x', 'Main', 'a/b', '']) {
        await expect(
          store.addChannel({ id: first, channel: newChannel({ channel, entries: MAIN() }) }),
        ).rejects.toMatchObject({ name: 'StoreError' });
      }

      await expect(
        store.addChannel({
          id: UNKNOWN,
          channel: newChannel({ channel: 'tree', entries: TREE() }),
        }),
      ).rejects.toMatchObject({ reason: 'not_found' });
      expect(await store.channels(first)).toEqual(['main']);
    });
  });
}
