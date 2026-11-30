import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { agentLog, ev } from './channel-log.fake.js';
import { earlierConversation } from './earlier-conversation.fake.js';
import { loopBody } from './loop-events.fake.js';
import { conversationId } from './stored-conversation.fake.js';

/** Test-only: the `opened` entry of an agent channel of the earlier form, naming its parent when given. */
export const agentOpened = (params: {
  channel: string;
  spawnedAt?: { channel: string; cursor: string };
}) => ({
  channel: params.channel,
  cursor: 's0',
  at: 1,
  type: 'opened',
  node: { id: params.channel, kind: 'agent' },
  ...(params.spawnedAt && { spawnedAt: params.spawnedAt }),
});

/** Test-only: stores `entries` as the channel `channel` of the stored conversation. */
export async function put(params: {
  store: MemoryConversationStore;
  channel: string;
  entries: ChannelEntry[];
}) {
  for (const entry of params.entries) {
    await params.store.channel({ id: conversationId, channel: params.channel }).append(entry);
  }
}

/** Test-only: stores the tree channel and a command's channel: a conversation with no agent channel. */
export async function putTreeAndCommand(store: MemoryConversationStore) {
  await put({
    store,
    channel: 'tree',
    entries: [{ channel: 'tree', cursor: 's0', at: 1, type: 'opened' }],
  });
  await put({
    store,
    channel: 'cmd-1',
    entries: [
      {
        channel: 'cmd-1',
        cursor: 'b0',
        at: 1,
        type: 'opened',
        node: { id: 'cmd-1', kind: 'command' },
      },
    ],
  });
}

/**
 * Test-only: the earlier conversation with an agent channel that cannot be read (`broken-1`: its
 * first cursor is a byte position, so `not_numbered`) and a child of it (`orphan-1`), which is
 * held behind it.
 */
export async function withBrokenChannel() {
  const world = await earlierConversation();

  await put({
    store: world.store,
    channel: 'broken-1',
    entries: [
      { ...agentOpened({ channel: 'broken-1' }), cursor: 'b0' },
      { channel: 'broken-1', cursor: 'b5', at: 2, type: 'updated' },
    ],
  });
  await put({
    store: world.store,
    channel: 'orphan-1',
    entries: [
      agentOpened({ channel: 'orphan-1', spawnedAt: { channel: 'broken-1', cursor: 'b0' } }),
    ],
  });

  return world;
}

/** Test-only: what a write to `broken-1` that changes its stat but not what is wrong with it. */
export const brokenAgain = (): ChannelEntry => ({
  channel: 'broken-1',
  cursor: 'b9',
  at: 3,
  type: 'updated',
});

/**
 * Test-only: a readable agent channel `flaky-1`, of the earlier form: the entries it has now
 * (`stored`) and the one that is written to it later (`later`), which changes its stat.
 */
export function flakyAgentLog(): { stored: ChannelEntry[]; later: ChannelEntry } {
  const [opened, one, two] = agentLog([ev(loopBody.text('one')), ev(loopBody.text('two'))]).map(
    (entry) => ({
      ...entry,
      channel: 'flaky-1',
      ...(entry.type === 'opened' && { node: { id: 'flaky-1', kind: 'agent' } }),
    }),
  );

  if (!opened || !one || !two) throw new Error('The log has three entries');

  return { stored: [opened, one], later: two };
}

/**
 * Test-only: `store` whose channel `channel` reads its first entry and then fails with a store's
 * error while `state.failing` is true: a disk that cannot be read now, which a repair mends.
 */
export function unreadableWhileFailing(params: {
  store: MemoryConversationStore;
  channel: string;
}): Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'> & {
  state: { failing: boolean };
} {
  const { store, channel } = params;
  const state = { failing: true };

  async function* afterFirst(entries: AsyncIterable<ChannelEntry>) {
    let read = 0;

    for await (const entry of entries) {
      if (read >= 1) throw new StoreError({ reason: 'failed', message: 'The disk failed' });

      read += 1;
      yield entry;
    }
  }

  return {
    state,
    channel: (each) => ({
      ...store.channel(each),
      read: (from) =>
        state.failing && each.channel === channel
          ? afterFirst(store.channel(each).read(from))
          : store.channel(each).read(from),
    }),
    channels: (id) => store.channels(id),
    migrateChannels: (id) => store.migrateChannels(id),
  };
}
