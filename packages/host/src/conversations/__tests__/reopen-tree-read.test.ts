import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelLog } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { hostTellingProblems } from '../../testing/conversations.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';

/** A store whose tree channel cannot be read while `failing` is set, as a disk that refuses the read. */
class TreeReadFailingStore extends MemoryConversationStore {
  failing: StoreError | undefined;

  override channel(params: { id: ConversationId; channel: string }): ChannelLog {
    const log = super.channel(params);

    if (params.channel !== 'tree') return log;

    return {
      ...log,
      read: (from) => {
        if (this.failing) throw this.failing;

        return log.read(from);
      },
    };
  }
}

/** A closed conversation of the real runtime, with sub-agents, kept in a store that can fail the tree read. */
async function keptWithTree() {
  const store = new TreeReadFailingStore();
  const { id, conversations } = await nativeConversation({ store });

  await conversations.close(id);

  return { store, id };
}

describe('reopening a conversation whose tree channel cannot be read', () => {
  useFixedClock();

  it('fails the reopen when the disk refuses the read, and restores the sessions once it does not', async () => {
    const { store, id } = await keptWithTree();
    const host = hostTellingProblems(store);

    store.failing = new StoreError({ reason: 'failed', message: 'the disk refused the read' });

    await expect(host.conversations.reopen(id)).rejects.toMatchObject({ reason: 'failed' });
    expect(() => host.conversations.get(id)).toThrow();
    expect(host.problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([]);

    store.failing = undefined;

    await host.conversations.reopen(id);

    expect(
      host.conversations
        .get(id)
        .harness.sessions.list()
        .map(({ title }) => title),
    ).toEqual(['first', 'settled', 'failed']);
    expect(host.problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([]);
  });

  it('opens with an empty log and a gap when the tree is damaged: that is data, not a refused read', async () => {
    const { store, id } = await keptWithTree();
    const host = hostTellingProblems(store);

    store.failing = new StoreError({ reason: 'invalid', message: 'a damaged entry' });

    await host.conversations.reopen(id);

    expect(host.conversations.get(id).harness.sessions.list()).toHaveLength(1);
    expect(host.problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([
      { id, kind: 'restore_gaps', lostSessions: 0, factsUnknown: 0, noUsableTree: true },
    ]);
  });
});
