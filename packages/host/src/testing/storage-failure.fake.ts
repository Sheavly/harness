import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { Conversations } from '../conversations/conversations.service.js';

/**
 * Test-only: makes `store` fail its next write and has conversation `id` of `conversations` (kept
 * in that store) write its index, so the host's keeper holds it as failed and refuses what a
 * failed conversation refuses (`storage_failed`). Resolves once the failure has been noticed.
 */
export async function failStorageOf(params: {
  store: MemoryConversationStore;
  conversations: Conversations;
  id: ConversationId;
}): Promise<void> {
  const { store, conversations, id } = params;

  store.failWith(new Error('ENOSPC'));
  conversations.rename({ id, title: 'Renamed' });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
