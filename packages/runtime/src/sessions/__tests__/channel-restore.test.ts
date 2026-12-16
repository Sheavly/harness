import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, LegacyStream } from '@sheavly/core/store/store.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { AgentNodeView, ResumedTree } from '../../nodes/nodes.types.js';
import { readRestoredLog } from '../channel-restore.helper.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000f1');
const MAIN_NODE = nodeIdSchema.parse('a1');

/** A store that says how often its stream was read: a restore from the channels reads none of it. */
class StreamWatchingStore extends MemoryConversationStore {
  streamReads = 0;

  override legacyStream(conversation: Parameters<MemoryConversationStore['legacyStream']>[0]) {
    const stream = super.legacyStream(conversation);
    const watched: LegacyStream = {
      read: (from) => {
        this.streamReads += 1;

        return stream.read(from);
      },
    };

    return watched;
  }
}

/** The tree of a conversation whose bounded view holds no node at all, but whose ledger has its main agent. */
function evictedRootTree(): Extract<ResumedTree, { tree: unknown }> {
  const main: AgentNodeView = {
    kind: 'agent',
    id: MAIN_NODE,
    title: 'Chat',
    state: 'idle',
    startedAt: 1,
    sessionId: sessionIdSchema.parse('main'),
  };

  return {
    next: 9,
    last: { cursor: 's8', at: 8 },
    tree: emptyTree(),
    released: [],
    agents: [main],
  };
}

const opened: ChannelEntry = {
  channel: 'a1',
  cursor: 's0',
  at: 1,
  type: 'opened',
  node: { id: 'a1', title: 'Chat' },
};

describe('restoring a conversation from its channels', () => {
  it('goes by the agents the tree channel ever held, not by the nodes its bounded view still has', async () => {
    const store = new StreamWatchingStore();
    const log = await readRestoredLog({ store, id, resumedTree: evictedRootTree() });

    expect(log.sessions.map((session) => session.id)).toEqual(['main']);
    expect(store.streamReads).toBe(0);
  });

  it('counts a live session whose channel is missing as facts unknown, though the store reads it as empty', async () => {
    const store = new StreamWatchingStore();
    const log = await readRestoredLog({ store, id, resumedTree: evictedRootTree() });

    expect(log.gaps).toEqual({ lostSessions: 0, factsUnknown: 1 });
  });

  it('counts no gap for a session whose channel holds entries, though none says its usage', async () => {
    const store = new StreamWatchingStore();

    await store.channel({ id, channel: 'a1' }).append(opened);

    const log = await readRestoredLog({ store, id, resumedTree: evictedRootTree() });

    expect(log.gaps).toBeUndefined();
  });

  it('throws the store error of a tree read the disk refused: no data was found, so nothing is dropped', async () => {
    const store = new StreamWatchingStore();
    const failure = new StoreError({ reason: 'failed', message: 'the disk refused the read' });

    await expect(readRestoredLog({ store, id, resumedTree: { failure } })).rejects.toBe(failure);
    expect(store.streamReads).toBe(0);
  });

  it.each<[string, ResumedTree | undefined]>([
    ['no tree stored', undefined],
    [
      'a tree with a damaged entry',
      { failure: new StoreError({ reason: 'invalid', message: 'x' }) },
    ],
    [
      'a tree file the store read and found damaged',
      { failure: new StoreError({ reason: 'failed', message: 'x', damaged: true }) },
    ],
    ['a tree with no main agent', { ...evictedRootTree(), agents: [] }],
  ])('gives an empty log and a gap, and reads no stream, for %s', async (_name, resumedTree) => {
    const store = new StreamWatchingStore();

    await store.channel({ id, channel: 'a1' }).append(opened);

    const log = await readRestoredLog({ store, id, resumedTree });

    expect(log.sessions).toEqual([]);
    expect(log.lastTokens).toEqual([]);
    expect([...log.openNodes]).toEqual([]);
    expect(log.gaps).toEqual({ lostSessions: 0, factsUnknown: 0, noUsableTree: true });
    expect(store.streamReads).toBe(0);
  });
});
