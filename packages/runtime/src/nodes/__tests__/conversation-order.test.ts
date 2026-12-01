import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { orderSchema } from '@sheavly/protocol/channel/cursor.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { readChannel } from '../../testing/stored-channels.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import {
  reopenedTreeConversation,
  treeConversation,
} from '../../testing/tree-conversation.fake.js';
import { usageConversation } from '../../testing/usage-conversation.fake.js';
import { ConversationOrder } from '../conversation-order.service.js';
import { UNREADABLE_ORDER_GUARD } from '../nodes.constants.js';

const entry = (params: { channel: string; cursor: string; type: string; order?: number }) => ({
  at: 1,
  ...params,
});

/** The order the next entry stamped by `order` gets. */
const nextOf = (order: ConversationOrder) =>
  order.stamp(entry({ channel: 'x', cursor: 's0', type: 'x' })).order;

/** A store holding `entries` as they are, on their channels. */
async function stored(entries: ChannelEntry[]) {
  const store = new MemoryConversationStore();

  for (const each of entries) {
    await store.channel({ id: conversationId, channel: each.channel }).append(each);
  }

  return store;
}

/** `real`, except that reading channel `name` fails. */
function unreadableChannel(params: { real: MemoryConversationStore; name: string }) {
  const { real, name } = params;

  return {
    channels: (id: ConversationId) => real.channels(id),
    channel: (each: { id: ConversationId; channel: string }) => {
      const log = real.channel(each);

      if (each.channel !== name) return log;

      return {
        ...log,
        read: () => {
          throw new StoreError({ reason: 'failed', message: 'disk gone' });
        },
      };
    },
  };
}

/** Every entry of every channel `store` holds for the conversation. */
async function everyEntry(store: MemoryConversationStore) {
  const channels = await store.channels(conversationId);
  const logs = await Promise.all(
    channels.map((channel) => readChannel({ store, id: conversationId, channel })),
  );

  return logs.flat();
}

const byOrder = (a: ChannelEntry, b: ChannelEntry) => Number(a.order) - Number(b.order);

describe('the conversation’s write order', () => {
  it('gives each entry the next number, starting where it was told to, replacing a number it had', () => {
    const order = new ConversationOrder(5);
    const first = order.stamp(entry({ channel: 'tree', cursor: 's0', type: 'opened' }));
    const second = order.stamp(entry({ channel: 'a', cursor: 's0', type: 'opened', order: 1 }));

    expect([first.order, second.order]).toEqual([5, 6]);
  });

  it('starts a new conversation at 0', () => {
    expect(nextOf(new ConversationOrder())).toBe(0);
  });

  it('saturates at the most an order may be and never goes past it', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const order = new ConversationOrder(max - 2);
    const stamped = Array.from({ length: 6 }, () =>
      order.stamp(entry({ channel: 'x', cursor: 's0', type: 'x' })),
    );

    expect(stamped.map((each) => each.order)).toEqual([max - 2, max - 1, max, max, max, max]);
    expect(stamped.every((each) => orderSchema.safeParse(each.order).success)).toBe(true);
    expect(nextOf(new ConversationOrder(max + 10))).toBe(max);
  });
});

describe('stamping what the writers store', () => {
  it('numbers the tree and the node channels one after another, in the order they were told', async () => {
    const world = treeConversation();
    const main = world.nodeOf(world.main.id);

    world.sessions.report({ id: world.main.id, status: 'one' });

    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    world.sessions.report({ id: world.main.id, status: 'two' });
    world.sessions.end({ id: child.id, state: 'completed' });
    await Promise.all([world.writer.flush(), world.tree.flush()]);

    const all = await everyEntry(world.store);
    const orders = all.map((each) => each.order);
    const nodes = all
      .filter((each) => each.channel !== 'tree')
      .toSorted(byOrder)
      .map(({ channel, type }) => `${channel === main ? 'main' : 'child'} ${type}`);

    expect(orders.every((order) => Number.isSafeInteger(order))).toBe(true);
    expect(new Set(orders).size).toBe(orders.length);
    // No gap: one counter went through the tree's and the nodes' entries alike.
    expect(all.toSorted(byOrder).map(({ order }) => order)).toEqual(orders.map((_, at) => at));
    expect(nodes).toEqual([
      'main opened',
      'main updated',
      'child opened',
      'main updated',
      'child closed',
    ]);

    for (const channel of ['tree', main]) {
      const own = all.filter((each) => each.channel === channel).map(({ order }) => Number(order));

      expect(own).toEqual(own.toSorted((a, b) => a - b));
    }
  });

  it('numbers the usage channel with the node channels from the same counter', async () => {
    const world = usageConversation();

    world.sessions.report({ id: world.main.id, status: 'one' });
    await Promise.all([world.writer.flush(), world.usage.flush()]);

    const orders = (await everyEntry(world.store)).map(({ order }) => order);

    expect(orders.toSorted()).toEqual(orders.map((_, at) => at));
  });
});

describe('going on from the stored write order', () => {
  it('starts at 0 for a conversation with nothing stored, and for one stored with no stamp', async () => {
    const empty = await ConversationOrder.readStored({
      store: new MemoryConversationStore(),
      id: conversationId,
    });
    const old = await ConversationOrder.readStored({
      store: await stored([entry({ channel: 'tree', cursor: 's0', type: 'opened' })]),
      id: conversationId,
    });

    expect(nextOf(empty)).toBe(0);
    expect(nextOf(old)).toBe(0);
  });

  it('goes on past the highest newest entry of every channel, one the reopen reads for nothing else included', async () => {
    const store = await stored([
      entry({ channel: 'tree', cursor: 's0', type: 'opened', order: 0 }),
      entry({ channel: 'tree', cursor: 's1', type: 'x', order: 7 }),
      // A channel that ended long ago, whose newest entry holds the highest number of all.
      entry({ channel: 'agent-old', cursor: 's0', type: 'opened', order: 2 }),
      entry({ channel: 'agent-old', cursor: 's1', type: 'closed', order: 40 }),
      // One with no stamp, and one whose newest entry is the lowest.
      entry({ channel: 'agent-bare', cursor: 's0', type: 'opened' }),
      entry({ channel: 'agent-low', cursor: 's0', type: 'opened', order: 3 }),
    ]);

    expect(nextOf(await ConversationOrder.readStored({ store, id: conversationId }))).toBe(41);
  });

  it.each([-3, 1.5, 'late'])(
    'is not stored by a store when it is %s, so none is read back',
    async (order) => {
      const bad = { ...entry({ channel: 'tree', cursor: 's0', type: 'opened' }), order };

      await expect(stored([bad])).rejects.toMatchObject({ reason: 'invalid' });
    },
  );

  it('starts a guard past the highest it could read when a channel cannot be read', async () => {
    const real = await stored([
      entry({ channel: 'tree', cursor: 's0', type: 'opened', order: 9 }),
      entry({ channel: 'agent-bad', cursor: 's0', type: 'opened', order: 50 }),
    ]);
    const order = await ConversationOrder.readStored({
      id: conversationId,
      store: unreadableChannel({ real, name: 'agent-bad' }),
    });

    expect(nextOf(order)).toBe(10 + UNREADABLE_ORDER_GUARD);
  });

  it('stamps the most an order may be, and still writes, after a stored newest entry holding it', async () => {
    const store = await stored([
      entry({ channel: 'tree', cursor: 's0', type: 'opened', order: 1 }),
      entry({ channel: 'tree', cursor: 's1', type: 'x', order: Number.MAX_SAFE_INTEGER }),
    ]);
    const order = await ConversationOrder.readStored({ store, id: conversationId });
    const next = order.stamp(entry({ channel: 'tree', cursor: 's2', type: 'x' }));

    expect(next.order).toBe(Number.MAX_SAFE_INTEGER);
    expect(orderSchema.safeParse(next.order).success).toBe(true);
    // The store refuses an order its schema does not accept, so a write that lands is a valid one.
    await store.channel({ id: conversationId, channel: 'tree' }).append(next);
    expect(nextOf(order)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('clamps the guard too when the highest it read is near the limit', async () => {
    const real = await stored([
      entry({
        channel: 'tree',
        cursor: 's0',
        type: 'opened',
        order: Number.MAX_SAFE_INTEGER - 5,
      }),
      entry({ channel: 'agent-bad', cursor: 's0', type: 'opened' }),
    ]);
    const order = await ConversationOrder.readStored({
      id: conversationId,
      store: unreadableChannel({ real, name: 'agent-bad' }),
    });

    expect(nextOf(order)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('starts a guard past 0 when the channels cannot be listed at all', async () => {
    const order = await ConversationOrder.readStored({
      id: conversationId,
      store: {
        channels: () => Promise.reject(new StoreError({ reason: 'failed', message: 'disk gone' })),
        channel: (each) => new MemoryConversationStore().channel(each),
      },
    });

    expect(nextOf(order)).toBe(UNREADABLE_ORDER_GUARD);
  });

  it('lets a reopened writer continue the numbering past every entry the stopped process stored', async () => {
    const first = treeConversation();

    await Promise.all([first.writer.flush(), first.tree.flush()]);

    const before = await everyEntry(first.store);
    const highest = Math.max(...before.map(({ order }) => Number(order)));
    const reopened = await reopenedTreeConversation(first.store);

    await Promise.all([reopened.writer.flush(), reopened.tree.flush()]);

    const added = (await everyEntry(first.store)).filter(
      (each) =>
        !before.some(({ channel, cursor }) => channel === each.channel && cursor === each.cursor),
    );
    const orders = added.toSorted(byOrder).map(({ order }) => Number(order));

    expect(added.length).toBeGreaterThan(0);
    expect(orders[0]).toBe(highest + 1);
    expect(orders).toEqual(orders.map((_, at) => highest + 1 + at));
  });
});
