import { describe, expect, it } from 'vitest';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { preChannelCopyOf } from '../../testing/pre-channel-store.fake.js';
import { idlessCopyOf, ReadCountingStore } from '../../testing/restore-stores.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

/** A new host on `store` and what a reopen of it tells the app. */
function hostOn(store: ConversationStore) {
  const problems: StoredChannelsProblem[] = [];
  const { conversations } = scriptedConversations({
    store,
    replies: [say('again')],
    onStoredChannelsProblem: (problem) => problems.push(problem),
  });

  return { conversations, problems };
}

/** An entry of an old stream that starts the main session, with the `seq` it is given. */
function streamEntryAt(seq: number): LegacyStreamEntry {
  const main = sessionIdSchema.parse('main');

  return {
    seq,
    at: 1,
    sessionId: main,
    kind: 'update',
    update: {
      type: 'session_started',
      session: { id: main, rootId: main, depth: 1, title: 'Chat', state: 'idle', startedAt: 1 },
    },
  };
}

const gapsOf = (problems: readonly StoredChannelsProblem[]) =>
  problems.filter(({ kind }) => kind === 'restore_gaps');

describe('what a reopen from the channels could not put back', () => {
  useFixedClock();

  it('is counted once per reopen for a conversation stored before the session id: every sub-agent it had', async () => {
    const { id, store: kept, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const idless = await idlessCopyOf({ source: kept, id });
    const reopens = [hostOn(idless), hostOn(idless)];

    for (const { conversations: host } of reopens) {
      await host.reopen(id);
      await host.close(id);
    }

    // Their nodes are still on the tree with no id, so the next reopen finds them again.
    for (const { problems } of reopens) {
      expect(gapsOf(problems)).toEqual([
        { id, kind: 'restore_gaps', lostSessions: 6, factsUnknown: 0 },
      ]);
    }
  });

  it('is nothing to tell for a conversation whose sessions all have their id', async () => {
    const { store, id, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const host = hostOn(store);

    await host.conversations.reopen(id);
    expect(gapsOf(host.problems)).toEqual([]);
  });

  it('counts the sessions whose agent channel the store could not read, and keeps what it found of the others', async () => {
    const store = new ReadCountingStore();
    const { id, conversations, harness } = await nativeConversation({ store });
    const { sessions } = harness;
    const settled = sessions.list().find(({ title }) => title === 'settled');
    const node = settled && sessions.nodeIdOf(settled.id);

    await conversations.close(id);

    if (!settled || !node) throw new Error('the world has a settled sub-agent');

    store.unreadable.add(node);

    const host = hostOn(store);

    await host.conversations.reopen(id);

    const restored = host.conversations.get(id).harness.sessions;

    expect(gapsOf(host.problems)).toEqual([
      { id, kind: 'restore_gaps', lostSessions: 0, factsUnknown: 1 },
    ]);
    expect(restored.lastTokens(settled.id)).toBeUndefined();
    expect(restored.list().filter(({ id: each }) => restored.lastTokens(each))).toHaveLength(2);
  });
});

describe('a reopen of a conversation that has channels and an old stream with a gap', () => {
  useFixedClock();

  /** The conversation, closed, then an old stream with a gap seeded, and a host that reopens it. */
  async function reopenedGapped() {
    const store = new MemoryConversationStore();
    const { id, conversations } = await nativeConversation({ store });

    await conversations.close(id);
    store.seedStream({ id, entries: [streamEntryAt(0), streamEntryAt(5)] });

    const host = hostOn(store);

    await host.conversations.reopen(id);

    return { id, ...host };
  }

  it('opens from the channels, never reads the stream, and takes the next prompt with nothing announced', async () => {
    const { id, conversations } = await reopenedGapped();
    const { sessions } = conversations.get(id).harness;

    await collect((await conversations.send({ id, prompt: { text: 'carry on' } })).events);

    expect(await announcedFailures({ conversations, id })).toEqual([]);
    expect(sessions.list().map(({ title }) => title)).toEqual(['first', 'settled', 'failed']);
    expect(sessions.releasedStarts()).toHaveLength(2);
  });

  it('closes all the same', async () => {
    const { id, conversations } = await reopenedGapped();

    await expect(conversations.close(id)).resolves.toBeUndefined();
  });
});

/** A conversation with no channels, as the stream alone keeps it; its migration is refused when asked. */
async function streamOnlyCopy(params: { refuse: boolean; nested?: boolean }) {
  const source = await nativeConversation({ nested: params.nested === true });

  await source.conversations.close(source.id);

  const store = await preChannelCopyOf({ source: source.store, id: source.id });

  if (params.refuse) store.refuse = new Error('refused');

  return { id: source.id, store };
}

describe('a reopen restored from the stream because the channels could not be built', () => {
  useFixedClock();

  /** A conversation with no channels whose migration is refused, and the host that reopens it. */
  async function fallbackReopened() {
    const { id, store } = await streamOnlyCopy({ refuse: true });
    const first = hostOn(store);

    await first.conversations.reopen(id);

    return { id, store, first };
  }

  const tokensOf = (host: ReturnType<typeof hostOn>, id: ConversationId) => {
    const { sessions } = host.conversations.get(id).harness;

    return sessions.list().map((session) => [session.title, sessions.lastTokens(session.id)]);
  };

  it('has the tokens of its sub-agents the first time, from the stream, and none the next time: their new channels are empty', async () => {
    const { id, store, first } = await fallbackReopened();
    const fromStream = tokensOf(first, id);

    await first.conversations.close(id);

    const second = hostOn(store);

    await second.conversations.reopen(id);

    const fromChannels = tokensOf(second, id);

    expect(fromStream.filter(([, tokens]) => tokens !== undefined)).toHaveLength(3);
    // Pinned: the restored sessions have nodes with channels that hold nothing of what they used.
    expect(fromChannels.filter(([, tokens]) => tokens !== undefined)).toHaveLength(0);
  });
});

/** What one reopen of conversation `id` restored, and what it then left on the tree channel. */
async function reopenedOnce(params: { store: ConversationStore; id: ConversationId }) {
  const { store, id } = params;
  const host = hostOn(store);

  await host.conversations.reopen(id);

  const { sessions } = host.conversations.get(id).harness;
  const restored = {
    titles: sessions.list().map(({ title }) => title),
    released: sessions.releasedStarts().length,
    lost: host.problems.reduce(
      (total, problem) => total + (problem.kind === 'restore_gaps' ? problem.lostSessions : 0),
      0,
    ),
  };

  await host.conversations.close(id);

  const stored = await TreeChannelWriter.readStored({ store, id });

  if (!stored || 'failure' in stored) throw new Error('the reopen left no tree to read');

  const tree = {
    subAgents: stored.agents.filter(({ parent }) => parent !== undefined).map(({ title }) => title),
    released: stored.released.length,
  };

  return { restored, tree };
}

describe('the tree a reopen restored from the stream writes', () => {
  useFixedClock();

  it('holds the sub-agents that ended and the sessions released', async () => {
    const { id, store } = await streamOnlyCopy({ refuse: true });
    const first = await reopenedOnce({ store, id });

    expect(first.restored.titles).toEqual(['first', 'settled', 'failed']);
    expect(first.restored.released).toBe(2);
    expect(first.tree).toEqual({ subAgents: ['settled', 'failed'], released: 2 });
  });

  it('restores the same sessions at the next reopen, and again at the one after', async () => {
    const { id, store } = await streamOnlyCopy({ refuse: true });
    const first = await reopenedOnce({ store, id });
    const second = await reopenedOnce({ store, id });
    const third = await reopenedOnce({ store, id });

    expect(second.restored).toEqual(first.restored);
    expect(third.restored).toEqual(first.restored);
    expect(third.tree).toEqual(first.tree);
  });

  it('holds nothing of sub-agents for a stream that had none', async () => {
    const source = new MemoryConversationStore();
    const first = scriptedConversations({ store: source, replies: [say('one')] });
    const id = await first.conversations.start();

    await collect((await first.conversations.send({ id, prompt: { text: 'ask' } })).events);
    await first.conversations.close(id);

    const store = await preChannelCopyOf({ source, id });

    store.refuse = new Error('refused');

    const reopened = await reopenedOnce({ store, id });

    expect(reopened.restored.released).toBe(0);
    expect(reopened.tree).toEqual({ subAgents: [], released: 0 });
  });

  it('is not added to when the conversation already has a tree', async () => {
    const { id, store: kept, conversations } = await nativeConversation();

    await conversations.close(id);

    const before = await readChannel({ store: kept, id, channel: 'tree' });

    await reopenedOnce({ store: kept, id });

    const after = await readChannel({ store: kept, id, channel: 'tree' });

    const added = after.slice(before.length).map((entry) => treeChannelEntrySchema.parse(entry));
    const addedNodes = added.flatMap((entry) =>
      entry.type === 'node_opened' || entry.type === 'node_closed' ? [entry.node.id] : [],
    );

    expect(after.slice(0, before.length)).toEqual(before);
    // Only the reopen's own main agent opening and closing: no closed node of a restored sub-agent.
    expect(added.map(({ type }) => type)).toEqual(['node_opened', 'node_closed']);
    expect(new Set(addedNodes).size).toBe(1);
  });

  it('is written in order: the tree opens, each node after its parent, then the releases, and it folds to the registry', async () => {
    const { id, store } = await streamOnlyCopy({ refuse: true, nested: true });
    const host = hostOn(store);

    await host.conversations.reopen(id);

    const { harness } = host.conversations.get(id);

    await harness.treeChannel?.flush();

    const written = (await readChannel({ store, id, channel: 'tree' })).map((entry) =>
      treeChannelEntrySchema.parse(entry),
    );
    const nodeEntries = written.flatMap((entry) =>
      entry.type === 'node_opened' || entry.type === 'node_closed' ? [entry] : [],
    );
    const inRegistry = harness.nodes
      .list()
      .flatMap((node) => (node.kind === 'agent' ? [node] : []));

    expect(written.map(({ type }) => type)).toEqual([
      'opened',
      'node_opened',
      'node_closed',
      'node_closed',
      'node_closed',
      'session_released',
      'session_released',
      // The refused migration, noted once the restore has written its tree.
      'storage_failed',
    ]);
    expect(nodeEntries.map(({ node }) => node.id)).toEqual(inRegistry.map(({ id: node }) => node));
    expect(nodeEntries.map(({ node }) => node.title)).toEqual([
      'first',
      'settled',
      'settled child',
      'failed',
    ]);

    const titleOf = new Map(nodeEntries.map(({ node }) => [node.id, node.title]));

    // Each node's parent is written before it: the nested one names the sub-agent above it.
    expect(
      nodeEntries.map(({ node }) => [
        node.title,
        node.parent === undefined ? undefined : titleOf.get(node.parent),
      ]),
    ).toEqual([
      ['first', undefined],
      ['settled', 'first'],
      ['settled child', 'settled'],
      ['failed', 'first'],
    ]);

    // Read before the close, which ends the main agent on the tree and in no registry yet.
    const stored = await TreeChannelWriter.readStored({ store, id });

    if (!stored || 'failure' in stored) throw new Error('the reopen left no tree to read');

    expect(
      stored.agents.map(({ id: node, parent, state }) => ({ id: node, parent, state })),
    ).toEqual(inRegistry.map(({ id: node, parent, state }) => ({ id: node, parent, state })));
    await host.conversations.close(id);
  });

  it('is what the migration wrote for a migrated conversation: a node for each sub-agent the stream names, released ones too', async () => {
    const { id, store } = await streamOnlyCopy({ refuse: false });
    const first = await reopenedOnce({ store, id });
    const second = await reopenedOnce({ store, id });

    expect(first.tree).toEqual({
      subAgents: ['released', 'released child', 'settled', 'failed'],
      released: 2,
    });
    expect(second.tree).toEqual(first.tree);
  });
});
