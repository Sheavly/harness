import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';

/**
 * Removes stored conversation `id` from `store`, whole: its index entry, stream, histories,
 * channels and outputs. Throws `conversation_live` when `isBusy` says a live conversation or a
 * reopen owns it (it can still write, and a write after the delete would make its folder again),
 * and `not_found` when the store keeps none, and `storage_failed` when the store cannot remove it
 * (it may then hold some of its files: see the store's `delete`). Nothing awaits between the last
 * busy test and the store's `delete`, so a reopen cannot begin in between.
 */
export async function deleteStoredConversation(params: {
  store: ConversationStore;
  id: ConversationId;
  isBusy: () => boolean;
}): Promise<void> {
  const { store, id, isBusy } = params;

  refuseWhenBusy({ id, isBusy });

  if (!(await store.list()).some((stored) => stored.id === id)) {
    throw new ConversationsError({
      reason: 'not_found',
      message: `No stored conversation ${id}: it was deleted, or never kept`,
    });
  }

  // The lookup awaited: a reopen that arrived meanwhile wins and refuses the delete here. One that
  // arrives once `store.delete` has started waits for it instead, and finds nothing.
  refuseWhenBusy({ id, isBusy });

  try {
    await store.delete(id);
  } catch (caughtError) {
    // The store's failure is the conversation's storage failing, which a transport answers as such.
    if (!(caughtError instanceof StoreError)) throw caughtError;

    throw new ConversationsError({
      reason: 'storage_failed',
      message: `Conversation ${id} could not be deleted: its storage failed`,
      cause: caughtError,
    });
  }
}

function refuseWhenBusy(params: { id: ConversationId; isBusy: () => boolean }): void {
  if (!params.isBusy()) return;

  throw new ConversationsError({
    reason: 'conversation_live',
    message: `Conversation ${params.id} is live or being reopened: close it first (DELETE /conversations/${params.id})`,
  });
}
