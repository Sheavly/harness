import { describe, expect, it } from 'vitest';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { hostTellingProblems } from '../../testing/conversations.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';

describe('a conversation whose tree dropped nodes (it holds at most MAX_TREE_NODES)', () => {
  useFixedClock();

  it('reopens from the channels with the released sub-agents and the ended ones a report is owed for still there, and nothing lost', async () => {
    const { store, id, conversations } = await nativeConversation({ commands: 1_100 });

    await conversations.close(id);

    const stored = await TreeChannelWriter.readStored({ store, id });
    const nodes = stored && 'tree' in stored ? stored.tree.nodes : [];

    // The tree no longer holds the sub-agents, so only the entries the restore reads them from do.
    expect(nodes).toHaveLength(MAX_TREE_NODES);
    expect(nodes.filter((node) => node.kind === 'agent' && node.parent !== undefined)).toEqual([]);

    const host = hostTellingProblems(store);

    await host.conversations.reopen(id);

    const { sessions } = host.conversations.get(id).harness;

    expect(sessions.list().map(({ title }) => title)).toEqual(['first', 'settled', 'failed']);
    expect(sessions.releasedStarts()).toHaveLength(2);
    expect(host.problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([]);
  });

  it('answers a publish for a released session as released, not as one that never was', async () => {
    const { store, id, conversations } = await nativeConversation({ commands: 1_100 });

    await conversations.close(id);

    const host = hostTellingProblems(store);

    await host.conversations.reopen(id);

    const { sessions } = host.conversations.get(id).harness;
    const released = sessions.releasedStarts();

    expect(released).toHaveLength(2);

    for (const { id: sessionId } of released) {
      expect(sessions.isReleased(sessionId)).toBe(true);
      expect(() =>
        sessions.publish({ sessionId, event: { seq: 0, type: 'usage', usage: { tokens: null } } }),
      ).toThrow(expect.objectContaining({ reason: 'session_released' }));
    }
  });
});
