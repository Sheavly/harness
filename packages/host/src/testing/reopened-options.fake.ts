import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { HarnessOptions } from '../host/host.types.js';

/**
 * Test-only: the `resume` and `channels` options of `createHarness` for a conversation reopened
 * with `sessions` (the main session first, parents before children) and the node each of the
 * sessions in `openNodes` goes on with, as a reopen from the channels hands them: the counter
 * starts past the highest node number named, and the channels are stored in memory.
 */
export function reopenedHarnessOptions(params: {
  sessions: SessionInfo[];
  openNodes: ReadonlyMap<SessionId, NodeId>;
}): Pick<HarnessOptions, 'resume' | 'channels'> {
  const { sessions, openNodes } = params;
  const store = new MemoryConversationStore();
  const highest = Math.max(0, ...[...openNodes.values()].map((node) => Number(node.slice(1))));

  return {
    resume: { sessions, lastTokens: [], openNodes },
    channels: {
      order: new ConversationOrder(),
      log: (channel: string) => store.channel({ id: conversationId, channel }),
      reopened: true,
      ids: new NodeIds(highest),
    },
  };
}
