import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ApprovalRegistry } from '../approvals/approvals.service.js';
import { ConversationOrder } from '../nodes/conversation-order.service.js';
import { NodeIds } from '../nodes/node-ids.service.js';
import { treeNodeIdsOf } from '../nodes/node-ids.utils.js';
import type { ResumedTree } from '../nodes/nodes.types.js';
import { TreeChannelWriter } from '../nodes/tree-channel-writer.service.js';
import { readChannel } from './stored-channels.fake.js';
import { conversation, conversationId } from './stored-conversation.fake.js';

/**
 * Test-only: a conversation (`conversation`) whose tree channel is stored too, in the same memory
 * store, with an approval registry that has a listener, so a request waits instead of failing for
 * want of one. `treeFailures` hears what the tree writer reports; the node channels' is `failures`.
 */
export function treeConversation(
  params: {
    store?: MemoryConversationStore;
    resumed?: ResumedTree | undefined;
    order?: ConversationOrder;
    ids?: NodeIds;
  } = {},
) {
  const world = conversation(params);
  const approvals = new ApprovalRegistry();
  const treeFailures: StoreError[] = [];

  approvals.subscribe(() => undefined);

  const tree = TreeChannelWriter.attach({
    nodes: world.sessions.nodes,
    tasks: world.tasks,
    approvals,
    sessions: world.sessions,
    nodeIdOf: (session) => world.sessions.nodeIdOf(session),
    storage: {
      order: world.order,
      log: (channel) => world.store.channel({ id: conversationId, channel }),
      onFailure: (failure) => treeFailures.push(failure),
      resumedTree: params.resumed,
    },
  });

  return { ...world, approvals, tree, treeFailures };
}

/**
 * Test-only: the same conversation reopened by another process: a new set of registries (a main
 * agent of its own) on `store`, whose tree writer goes on from what the stopped process stored.
 */
export async function reopenedTreeConversation(store: MemoryConversationStore) {
  const resumed = await TreeChannelWriter.readStored({ store, id: conversationId });

  const order = await ConversationOrder.readStored({ store, id: conversationId });
  const ids = await NodeIds.readStored({
    store,
    id: conversationId,
    known: treeNodeIdsOf(resumed),
  });

  return treeConversation({ store, resumed, order, ids });
}

/** Test-only: every entry of the tree channel, once the writes so far have landed. */
export async function treeEntriesOf(
  world: Pick<ReturnType<typeof treeConversation>, 'store' | 'tree'>,
): Promise<ChannelEntry[]> {
  await world.tree.flush();

  return readChannel({ store: world.store, id: conversationId, channel: 'tree' });
}
