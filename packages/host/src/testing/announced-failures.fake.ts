import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { Conversations } from '../conversations/conversations.service.js';
import type { Harness } from '../host/host.types.js';

/** What each test host's conversations have announced so far, by host and conversation id. */
const announced = new WeakMap<Conversations, Map<ConversationId, string[]>>();

/**
 * Test-only: starts keeping the `storage_failed` messages that `harness`, the one built for
 * conversation `id` of `conversations`, publishes on its run feed. The feed keeps nothing for a
 * listener that comes later, so a host builds each conversation with this.
 */
export function keepAnnouncedFailures(params: {
  conversations: Conversations;
  id: ConversationId;
  harness: Harness;
}): void {
  const { conversations, id, harness } = params;
  const byConversation = announced.get(conversations) ?? new Map<ConversationId, string[]>();
  const heard = byConversation.get(id) ?? [];

  byConversation.set(id, heard);
  announced.set(conversations, byConversation);
  harness.sessions.subscribeRun((record) => {
    if ('event' in record && record.event.type === 'storage_failed') {
      heard.push(record.event.error);
    }
  });
}

/** Test-only: the `storage_failed` messages conversation `id` has announced so far, in order. */
export async function announcedFailures(params: {
  conversations: Conversations;
  id: ConversationId;
}): Promise<string[]> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  return [...(announced.get(params.conversations)?.get(params.id) ?? [])];
}
