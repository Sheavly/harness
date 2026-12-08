import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import { refusedForFormat } from './format-refusal.helper.js';

/**
 * Throws `conversation_live` when `isBusy` says conversation `id` is live, being reopened or being
 * closed: the keeper of a live conversation writes its index, and a second writer would race it.
 * Only the id is repeated: a title is never echoed.
 */
export function refuseRenameWhenBusy(params: { id: ConversationId; isBusy: () => boolean }): void {
  if (!params.isBusy()) return;

  throw new ConversationsError({
    reason: 'conversation_live',
    message: `Conversation ${params.id} is live, being reopened or being closed: a live one is renamed through PUT /conversations/${params.id}/title`,
  });
}

/**
 * Gives stored conversation `id` the validated title `title` in `store`, and nothing else
 * (`updatedAt` stays). Throws `not_found` when the store keeps none (it was deleted, or never
 * kept) and `storage_failed` when the store cannot write its index.
 */
export async function renameStoredConversation(params: {
  store: ConversationStore;
  id: ConversationId;
  title: string;
}): Promise<void> {
  const { store, id, title } = params;

  try {
    await store.rename({ id, title });
  } catch (caughtError) {
    if (caughtError instanceof ConversationFormatError) throw refusedForFormat(caughtError);

    if (!(caughtError instanceof StoreError)) throw caughtError;

    if (caughtError.reason === 'not_found') {
      throw new ConversationsError({
        reason: 'not_found',
        message: `No stored conversation ${id}: it was deleted, or never kept`,
        cause: caughtError,
      });
    }

    throw new ConversationsError({
      reason: 'storage_failed',
      message: `Conversation ${id} could not be renamed: its storage failed`,
      cause: caughtError,
    });
  }
}
