import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { Conversations } from '../conversations/conversations.service.js';

/**
 * Test-only: makes `store` fail its next write and has conversation `id` of `conversations` (kept
 * in that store) write, so the host holds it as failed and refuses what a failed conversation
 * refuses (`storage_failed`). Resolves once the failure has been noticed.
 */
export async function failStorageOf(params: {
  store: MemoryConversationStore;
  conversations: Conversations;
  id: ConversationId;
}): Promise<void> {
  const { store, conversations, id } = params;
  const { sessions, mainSession } = conversations.get(id).harness;

  store.failWith(new Error('ENOSPC'));
  sessions.report({ id: mainSession.id, status: 'x' });
  await sessions.flushStore();
}
