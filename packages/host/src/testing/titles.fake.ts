import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { Conversations } from '../conversations/conversations.service.js';

/**
 * Test-only: every place conversation `id`'s title can be read, once the host's queued writes
 * are done: its main session, the live list, its details and the stored index. `stored` is
 * undefined for a host with no store.
 */
export async function titlesOf(params: { conversations: Conversations; id: ConversationId }) {
  const { conversations, id } = params;
  const live = conversations.get(id);

  await live.harness.nodeChannels?.flush();
  await live.harness.treeChannel?.flush();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  return {
    session: live.harness.sessions.get(live.harness.mainSession.id)?.title,
    listed: conversations.list().find((summary) => summary.id === id)?.title,
    details: (await conversations.details(id)).title,
    stored: (await conversations.listStored()).find((stored) => stored.id === id)?.title,
  };
}

/** Test-only: the one title all of `titlesOf`'s places hold, as the test expects it. */
export const everywhere = (title: string) => ({
  session: title,
  listed: title,
  details: title,
  stored: title,
});
