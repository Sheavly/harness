import { conversationTitleSchema } from '@sheavly/protocol/server/server.validator';
import { MAX_CONVERSATION_TITLE_CHARS } from '@sheavly/protocol/server/server.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { ConversationKeeper } from './keeper.service.js';
import type { LiveConversation } from './conversations.types.js';
import { setMainSessionTitle } from './titling.helper.js';

/**
 * `title` when it is one a client may give a conversation, else a `bad_request` error with a fixed
 * message: a title can hold a secret, so nothing it says is repeated.
 */
export function validTitleOf(title: string): string {
  if (conversationTitleSchema.safeParse(title).success) return title;

  throw new ConversationsError({
    reason: 'bad_request',
    message: `A title must be one line of plain text, not blank, with no invisible character, and at most ${String(MAX_CONVERSATION_TITLE_CHARS)} characters`,
  });
}

/**
 * Gives `live`, conversation `id`, the title `title`, already validated: the main session records
 * it and, when the conversation is kept, its index follows with the source `user`, even when the
 * title is the one it had. The keeper is looked up in `keepers` after the session changed: a
 * conversation closed while it went on has none, and its index is left alone.
 */
export function renameConversation(params: {
  id: ConversationId;
  live: LiveConversation;
  keepers: ReadonlyMap<ConversationId, ConversationKeeper>;
  title: string;
}): void {
  const { id, live, keepers, title } = params;

  setMainSessionTitle({ live, title });
  keepers.get(id)?.keepIndex({ title, titleSource: 'user' });
}
