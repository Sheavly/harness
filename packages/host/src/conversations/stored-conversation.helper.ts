import { now } from '@sheavly/core/clock/clock.helper';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import { treeNodeIdsOf } from '@sheavly/runtime/nodes/node-ids.utils';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { UsageChannelWriter } from '@sheavly/runtime/nodes/usage-channel-writer.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { ViewsRegistry } from '@sheavly/runtime/views/views-registry.service';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { StoredChannelsProblem, StoredConversationState } from './conversations.types.js';
import { tellProblem } from './lifecycle.helper.js';
import { migratePreChannelConversation } from './pre-channel-migration.helper.js';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { interruptedIfAbandoned, matchesStored, repairHistory } from './conversations.utils.js';
import { owedAgentReports } from './restored-reports.helper.js';

/**
 * The conversations `store` lists that match the filters, oldest first, a conversation marked open
 * that `isLive` does not own being `interrupted`. `search` matches the title, ignoring case.
 */
export async function listStoredConversations(params: {
  store: ConversationStore | undefined;
  isLive: (id: ConversationId) => boolean;
  search?: string | undefined;
  workspace?: string | undefined;
  profile?: string | undefined;
}): Promise<StoredConversation[]> {
  const { store, isLive, ...filters } = params;
  const stored = (await store?.list()) ?? [];

  return stored
    .filter((each) => matchesStored({ stored: each, ...filters }))
    .map((conversation) =>
      interruptedIfAbandoned({ conversation, isLive: isLive(conversation.id) }),
    );
}

/**
 * Reads everything reopening conversation `id` needs from `store`. Throws `not_found` when the
 * store has no such conversation, and a `StoreError` when its entries have a gap. A conversation
 * stored before the channel layout is given its channels first (`migratePreChannelConversation`),
 * so the tree, the order and the node numbers read below are the migrated set.
 */
export async function readStoredConversation(params: {
  store: ConversationStore;
  id: ConversationId;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<StoredConversationState> {
  const { store, id, onProblem } = params;
  const migration = await migratePreChannelConversation({ store, id, onProblem });
  const preChannelFailure = migration.outcome === 'failed' ? migration.reason : undefined;
  const stored = (await store.list()).find((conversation) => conversation.id === id);

  if (!stored) {
    throw new ConversationsError({
      reason: 'not_found',
      message: `No stored conversation ${id}: it was deleted, or never kept`,
    });
  }

  const logged = await readHistoryEntries(store.history({ id }));
  const at = now();
  const repaired = repairHistory({ messages: logged, at });

  assertRepairOnlyAppended({ id, logged, messages: repaired });

  // Where the tree channel stands and the tree it builds, for its writer to go on from. A channel
  // it cannot go on from is a failure in this value, not an error here: the conversation reopens.
  const resumedTree = await TreeChannelWriter.readStored({ store, id });
  // The sessions come from that tree and the agent channels, not the stream: the stream is read
  // only for a conversation whose tree cannot be used (a migration that failed, a damaged channel).
  const resume = await SessionRegistry.readRestoredLog({ store, id, resumedTree });

  // Sessions the channels could not give back are counted, once per reopen: a conversation stored
  // before the session id reopens with its sub-agents gone, and the log says how many.
  if (resume.gaps) {
    tellProblem({ onProblem, problem: { id, kind: 'restore_gaps', ...resume.gaps } });
  }

  // After the repair placeholders, so the log stays append-only and the model gets them once.
  const owed = await owedAgentReports({ store, id, resume, history: repaired, at });
  // The same for the usage channel: what each node used before, so the total still covers it.
  const resumedUsage = await UsageChannelWriter.readStored({ store, id });
  // And the views, with what each owner has written, so a reopen is no way past a budget.
  const resumedViews = await ViewsRegistry.readStored({ store, id });
  // One past the highest `order` any stored channel holds, the ones this reopen reads no more of included.
  const order = await ConversationOrder.readStored({ store, id });
  // Past the highest node number a channel or the tree names: a node of a kind an extension adds
  // keeps no channel, so only the tree says its id was used.
  const ids = await NodeIds.readStored({ store, id, known: treeNodeIdsOf(resumedTree) });

  return {
    preChannelFailure,
    order,
    ids,
    stored,
    logged: logged.length,
    messages: [...repaired, ...owed],
    resume,
    resumedTree,
    resumedUsage,
    resumed: { tree: resumedTree, usage: resumedUsage, views: resumedViews, order, ids },
  };
}

/**
 * Repair may only add entries after the logged ones, since the log is append-only and a
 * placeholder is written to it at the end. A call with no result that is followed by more history
 * would put one in the middle: that is a damaged or hand-edited log, refused rather than numbered
 * wrongly.
 */
function assertRepairOnlyAppended(params: {
  id: ConversationId;
  logged: readonly HistoryMessage[];
  messages: readonly HistoryMessage[];
}): void {
  const { id, logged, messages } = params;

  if (logged.every((entry, index) => messages[index] === entry)) return;

  throw new ConversationsError({
    reason: 'storage_failed',
    message: `The stored history of conversation ${id} has a tool call with no result before later entries, which cannot be repaired in an append-only log`,
  });
}
