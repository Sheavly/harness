import { now } from '@sheavly/core/clock/clock.helper';
import { ApprovalRegistry } from '../approvals/approvals.service.js';
import { ConversationOrder } from '../nodes/conversation-order.service.js';
import { NodeChannelWriter } from '../nodes/node-channel-writer.service.js';
import { NodeIds } from '../nodes/node-ids.service.js';
import { treeNodeIdsOf } from '../nodes/node-ids.utils.js';
import { NodeRegistry } from '../nodes/node-registry.service.js';
import { TreeChannelWriter } from '../nodes/tree-channel-writer.service.js';
import { SessionRegistry } from '../sessions/sessions.service.js';
import { TaskRegistry } from '../tasks/tasks.service.js';
import { conversationId } from './stored-conversation.fake.js';
import type { treeConversation } from './tree-conversation.fake.js';

/**
 * Test-only: a conversation reopened the way the host does it, with writers of its own: the stored
 * tree, the sessions and the counter are read, the channels of the agents that are not gone on with
 * are closed as lost, those that are are read where they stand, and the registries and both writers
 * are made on that. `world` is the conversation the stopped process left; its writes land first.
 * `options` bend what the host reads: `unreadChannels` are agent channels it did not read
 * (`resumedAgents` has no entry for them), and `treeUnread` hands the writers no stored tree, as
 * when the tree channel is missing, while the sessions are still read from it.
 */
export async function reopenedWithWriters(
  world: Pick<ReturnType<typeof treeConversation>, 'store' | 'writer' | 'tree'>,
  options: { unreadChannels?: readonly string[]; treeUnread?: boolean } = {},
) {
  const { store } = world;

  await world.writer.flush();
  await world.tree.flush();

  const resumedTree = await TreeChannelWriter.readStored({ store, id: conversationId });
  const resume = await SessionRegistry.readRestoredLog({ store, id: conversationId, resumedTree });
  const order = await ConversationOrder.readStored({ store, id: conversationId });
  const ids = await NodeIds.readStored({
    store,
    id: conversationId,
    known: treeNodeIdsOf(resumedTree),
  });
  const kept = [...(resume.openNodes?.values() ?? [])];
  const lost = await NodeChannelWriter.closeLost({
    store,
    id: conversationId,
    at: now(),
    order,
    keep: new Set(kept),
  });
  const resumedAgents = await NodeChannelWriter.readStoredAgents({
    store,
    id: conversationId,
    nodes: kept.filter((node) => !options.unreadChannels?.includes(node)),
  });
  const sessions = new SessionRegistry({ resume, nodes: new NodeRegistry({ ids }) });
  const tasks = new TaskRegistry(sessions.nodeOwners);
  const failures: Error[] = [];
  const storage = {
    order,
    log: (channel: string) => store.channel({ id: conversationId, channel }),
    onFailure: (failure: Error) => failures.push(failure),
    resumedTree: options.treeUnread ? undefined : resumedTree,
    resumedAgents,
    reopened: true as const,
    ids,
  };
  const writer = NodeChannelWriter.attach({ nodes: sessions.nodes, tasks, run: sessions, storage });
  const approvals = new ApprovalRegistry();

  approvals.subscribe(() => undefined);

  const tree = TreeChannelWriter.attach({
    nodes: sessions.nodes,
    tasks,
    approvals,
    sessions,
    nodeIdOf: (session) => sessions.nodeIdOf(session),
    storage,
  });
  const main = sessions.restoredMain();

  if (!main) throw new Error('a reopened conversation has a main session');

  return { store, sessions, tasks, writer, tree, resume, lost, failures, resumedAgents, main };
}
