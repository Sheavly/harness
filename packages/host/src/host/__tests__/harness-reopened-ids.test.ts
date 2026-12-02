import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import type { NodeChannelStorage, NodeCounterStorage } from '@sheavly/runtime/nodes/nodes.types';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { createHarness } from '../host.helper.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000e3');
const provider = () => routedProvider({ hi: [say('ok')] });

/** Channels in a memory store, with the node counter of a new conversation or of a reopened one. */
function channelsOf(counter: NodeCounterStorage): NodeChannelStorage {
  const store = new MemoryConversationStore();

  return {
    order: new ConversationOrder(),
    log: (channel) => store.channel({ id, channel }),
    ...counter,
  };
}

describe('createHarness for a conversation with stored channels', () => {
  it('numbers the main agent of a reopened conversation past the counter its store left', () => {
    const harness = createHarness({
      provider: provider(),
      title: 'hi',
      channels: channelsOf({ reopened: true, ids: new NodeIds(4) }),
    });

    expect(harness.sessions.nodeIdOf(harness.mainSession.id)).toBe('a5');
  });

  it('numbers the main agent of a new conversation from 1', () => {
    const harness = createHarness({ provider: provider(), title: 'hi', channels: channelsOf({}) });

    expect(harness.sessions.nodeIdOf(harness.mainSession.id)).toBe('a1');
  });
});
