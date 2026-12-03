import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { StoredChannelsProblem } from './conversations.types.js';
import { repairStoredChannels, requireStore } from './lifecycle.helper.js';
import { readStoredConversation } from './stored-conversation.helper.js';

/**
 * Reads stored conversation `id` and repairs its agent channels before this process has a node or
 * a writer of its own: they are moved to the item form and every node channel still open is closed
 * as lost, both once. The repair is best effort, since the stream is the record: what could not be
 * done is in `repaired`, for the caller to announce, and does not stop the reopen. Throws
 * `not_found` when the host keeps no store.
 */
export async function readAndRepairStored(params: {
  store: ConversationStore | undefined;
  id: ConversationId;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
}) {
  const { id, onProblem } = params;
  const store = requireStore({ store: params.store, id });
  const read = await readStoredConversation({ store, id, onProblem });
  const repaired = await repairStoredChannels({ store, id, order: read.order, onProblem });

  return { read, repaired };
}
