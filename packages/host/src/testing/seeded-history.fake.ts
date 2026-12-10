import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

/** Stores `entries` as session `session`'s history in `store`, as the keeper would. */
export async function seedHistory(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  session: SessionId;
  entries: readonly HistoryMessage[];
}): Promise<void> {
  const { store, id, session, entries } = params;

  await store.history({ id, session }).append(entries.map((entry, seq) => ({ seq, entry })));
}
