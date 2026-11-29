import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { Conversations } from '../conversations/conversations.service.js';

/** Test-only: the `storage_failed` messages conversation `id` has put on its stream so far. */
export async function announcedFailures(params: {
  conversations: Conversations;
  id: ConversationId;
}) {
  const heard: string[] = [];

  params.conversations.get(params.id).harness.sessions.subscribeEntries(
    (entry) => {
      if (entry.kind === 'event' && entry.event.type === 'storage_failed') {
        heard.push(entry.event.error);
      }
    },
    { replay: true },
  );
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  return heard;
}
