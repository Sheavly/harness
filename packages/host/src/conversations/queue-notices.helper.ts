import type { QueueUpdate } from '@sheavly/protocol/queue/queue.types';
import type { LiveConversation } from './conversations.types.js';

/**
 * Puts a change of the conversation's queue on its tree channel, where a client that follows it
 * learns what waits and which line started. The update carries the message id of the line it is
 * about; a conversation whose tree is not kept (no store) tells no one.
 */
export function publishQueueUpdate(params: { live: LiveConversation; update: QueueUpdate }): void {
  const { live, update } = params;
  const tree = live.harness.treeChannel;

  if (!tree) return;

  if (update.type === 'queue_changed') {
    tree.noteQueueChanged(update);

    return;
  }

  if (update.type === 'prompt_refused') {
    tree.notePromptRefused(update);

    return;
  }

  tree.notePromptStarted(update);
}
