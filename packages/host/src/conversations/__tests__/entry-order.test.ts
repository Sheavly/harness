import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { CONVERSATION_CHANNEL_NAMES } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { Harness } from '../../host/host.types.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import { UnstampedStore } from '../../testing/unstamped-store.fake.js';

type Kept = { store: MemoryConversationStore; id: ConversationId };

/** Every entry of every channel conversation `id` holds, in no order a reader may rely on. */
async function everyEntry({ store, id }: Kept): Promise<ChannelEntry[]> {
  const channels = await store.channels(id);
  const logs = await Promise.all(channels.map((channel) => readChannel({ store, id, channel })));

  return logs.flat();
}

/** Waits for every channel writer of `harness` to store what it was told. */
async function settle(harness: Harness) {
  await Promise.all([
    harness.nodeChannels?.flush(),
    harness.treeChannel?.flush(),
    harness.usageChannel?.flush(),
    harness.viewsChannel?.flush(),
  ]);
}

/** The entries a new process writes by reopening conversation `id` and sending one prompt, beyond `known`. */
async function addedByReopen(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  known: ChannelEntry[];
}) {
  const { store, id, known } = params;
  const next = scriptedConversations({ store, replies: [say('two')] });

  await next.conversations.reopen(id);
  await collect((await next.conversations.send({ id, prompt: { text: 'again' } })).events);
  await settle(next.conversations.get(id).harness);

  const seen = new Set(known.map(keyOf));

  return (await everyEntry({ store, id })).filter((each) => !seen.has(keyOf(each)));
}

const byOrder = (a: ChannelEntry, b: ChannelEntry) => Number(a.order) - Number(b.order);
const ordersOf = (entries: ChannelEntry[]) => entries.map(({ order }) => order);

function keyOf({ channel, cursor }: ChannelEntry) {
  return `${channel} ${cursor}`;
}

/** Sorts the way a replay does, with `compareEntryOrder`, which reads `channel`, `cursor`, `at`, `order`. */
const replayed = (entries: ChannelEntry[]) =>
  entries.toSorted((a, b) =>
    compareEntryOrder({
      a: { channel: a.channel, cursor: a.cursor, at: a.at, order: numberOrUndefined(a.order) },
      b: { channel: b.channel, cursor: b.cursor, at: b.at, order: numberOrUndefined(b.order) },
    }),
  );

function numberOrUndefined(value: unknown) {
  return typeof value === 'number' ? value : undefined;
}

describe('the write order of a kept conversation', () => {
  it('numbers the entries of every channel it writes from one counter, in the order they were told', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);
    const { harness } = conversations.get(id);

    harness.sessions.resume(harness.mainSession.id);

    const child = harness.sessions.startChild({
      parentId: harness.mainSession.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    harness.sessions.end({ id: child.id, state: 'completed' });
    await settle(harness);

    const entries = await everyEntry({ store, id });
    const channels = new Set(entries.map(({ channel }) => channel));
    const main = harness.sessions.nodeIdOf(harness.mainSession.id);
    const sub = harness.sessions.nodeIdOf(child.id);

    // The conversation's own channels, the main agent's channel and a sub-agent's.
    expect([...channels].toSorted()).toEqual([...CONVERSATION_CHANNEL_NAMES, main, sub].toSorted());
    // One counter: every number once, with no gap, whatever channel the entry is on.
    expect(entries.toSorted(byOrder).map(({ order }) => order)).toEqual(
      entries.map((_, position) => position),
    );
    expect(replayed(entries)).toEqual(entries.toSorted(byOrder));

    for (const channel of channels) {
      const own = ordersOf(entries.filter((each) => each.channel === channel));

      expect(own).toEqual(own.toSorted((a, b) => Number(a) - Number(b)));
    }

    // A prompt was decided before the run it started, on every channel that tells of it.
    const types = (channel: string | undefined) =>
      entries
        .filter((each) => each.channel === channel)
        .toSorted(byOrder)
        .map(({ type }) => type);
    const merged = entries.toSorted(byOrder);
    const at = (channel: string | undefined, type: string) =>
      merged.findIndex((each) => each.channel === channel && each.type === type);

    expect(types(main)[0]).toBe('opened');
    expect(types(main)).toContain('run_started');
    expect(at(main, 'opened')).toBeLessThan(at(main, 'run_started'));
    expect(at('tree', 'node_opened')).toBeLessThan(at('tree', 'node_closed'));
  });

  it('continues the numbering past every stored entry after a reopen, one on a channel nothing else reads included', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);

    await settle(conversations.get(id).harness);

    // A channel of a node that ended long ago: a reopen finds it only by listing the channels, and
    // its newest entry holds the highest number of the conversation.
    const high = (await everyEntry({ store, id })).length + 100;
    const old = store.channel({ id, channel: 'agent-old' });

    await old.append({ channel: 'agent-old', cursor: 's0', at: 1, type: 'opened', order: 3 });
    await old.append({ channel: 'agent-old', cursor: 's1', at: 2, type: 'closed', order: high });

    const before = await everyEntry({ store, id });
    const added = await addedByReopen({ store, id, known: before });
    const orders = added.toSorted(byOrder).map(({ order }) => order);

    expect(added.length).toBeGreaterThan(3);
    expect(orders).toEqual(orders.map((_, position) => high + 1 + position));
  });

  it('reopens a conversation stored with no stamp as it was, and its new entries start at 0 after the old ones', async () => {
    const store = new UnstampedStore();
    const { id } = await ranOnePrompt(store);

    store.earlier = false;

    const old = await everyEntry({ store, id });
    const added = await addedByReopen({ store, id, known: old });
    const merged = replayed(await everyEntry({ store, id }));

    expect(old.length).toBeGreaterThan(0);
    expect(old.every((each) => !('order' in each))).toBe(true);
    expect(added.toSorted(byOrder).map(({ order }) => order)).toEqual(
      added.map((_, position) => position),
    );
    // The entries stored before the stamp come first, then the new ones in the order they were told.
    expect(merged.slice(0, old.length).map(keyOf).toSorted()).toEqual(old.map(keyOf).toSorted());
    expect(merged.slice(old.length)).toEqual(added.toSorted(byOrder));
  });
});
