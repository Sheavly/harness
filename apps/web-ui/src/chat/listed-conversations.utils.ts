import type { ConversationSummary } from '@sheavly/protocol/server/server.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { ListedLine } from './chat.types.js';

/**
 * The list the page draws, from the kept conversations and the running ones: a running one is
 * listed once, with what is running of it, and a running one the store does not have yet is listed
 * too. The newest is first, as the user last looked at it.
 */
export function listedConversations(params: {
  stored: readonly StoredConversation[];
  live: readonly ConversationSummary[];
}): ListedLine[] {
  const { stored, live } = params;
  const liveById = new Map(live.map((conversation) => [conversation.id, conversation]));
  const fromStore = stored.map((kept): ListedLine => {
    const running = liveById.get(kept.id);

    liveById.delete(kept.id);

    return {
      id: kept.id,
      title: running?.title ?? kept.title,
      running: running !== undefined,
      working: running?.running ?? false,
      stored: kept,
      startedAt: kept.updatedAt,
    };
  });
  const notStored = [...liveById.values()].map((running): ListedLine => ({
    id: running.id,
    title: running.title,
    running: true,
    working: running.running,
    stored: undefined,
    startedAt: running.startedAt,
  }));

  return [...fromStore, ...notStored].sort((a, b) => b.startedAt - a.startedAt);
}
