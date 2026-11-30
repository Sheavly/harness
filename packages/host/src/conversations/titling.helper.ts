import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { conversationTitleOf, firstTypedText } from './conversation-title.utils.js';
import { DEFAULT_CONVERSATION_TITLE } from './conversations.constants.js';
import type { LiveConversation } from './conversations.types.js';

/**
 * Titles the main session of `live` from what the user `typed`, and returns the title, or
 * undefined and changes nothing when no title can be made of it (a prompt of only control
 * characters). The session announces the change, so a stored conversation restores it. Nothing is
 * logged or notified: a title can hold what the user did not mean to share.
 */
export function titleSessionFrom(params: {
  live: LiveConversation;
  typed: string;
}): string | undefined {
  const { live, typed } = params;
  const title = conversationTitleOf(typed);

  const session = live.harness.mainSession.id;

  // A conversation closed while its prompt starts has no session left, and `setTitle` throws for
  // one: titling must not fail a send whose run has begun.
  if (title === undefined || live.harness.sessions.get(session) === undefined) return undefined;

  live.harness.sessions.setTitle({ id: session, title });

  return title;
}

/** Whether `stored` has a title of its own, not the default a first prompt would replace. */
export function hasTitle(stored: StoredConversation): boolean {
  return stored.title !== DEFAULT_CONVERSATION_TITLE;
}

/**
 * `stored` with the title its history gives, for a conversation stored with the default title:
 * the main session of `live` is titled too. One that has a title already, or no user message to
 * take one from, is returned as it is. Only conversations that are reopened are filled this way.
 */
export function withTitleFromHistory(params: {
  stored: StoredConversation;
  live: LiveConversation;
  messages: readonly HistoryMessage[];
}): StoredConversation {
  const { stored, live, messages } = params;

  if (hasTitle(stored)) return stored;

  const title = titleSessionFromHistory({ live, messages });

  return title === undefined ? stored : { ...stored, title };
}

/** Titles the main session of `live` from the first user message of `messages`, if there is one. */
export function titleSessionFromHistory(params: {
  live: LiveConversation;
  messages: readonly HistoryMessage[];
}): string | undefined {
  const typed = firstTypedText(params.messages);

  return typed === undefined ? undefined : titleSessionFrom({ live: params.live, typed });
}
