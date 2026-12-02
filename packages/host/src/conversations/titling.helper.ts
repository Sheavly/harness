import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { conversationTitleOf, firstTypedText, titleSourceOf } from './conversation-title.utils.js';
import type { LiveConversation, TitleSource } from './conversations.types.js';

/**
 * Sets the title of the main session of `live`, and returns whether it did: a conversation closed
 * meanwhile has no session left, and `setTitle` throws for one, so titling must not fail a send
 * whose run has begun, or a rename. The session announces the change, so a stored conversation
 * restores it. Nothing is logged or notified: a title can hold what the user did not mean to share.
 */
export function setMainSessionTitle(params: { live: LiveConversation; title: string }): boolean {
  const { live, title } = params;
  const session = live.harness.mainSession.id;

  if (live.harness.sessions.get(session) === undefined) return false;

  live.harness.sessions.setTitle({ id: session, title });

  return true;
}

/**
 * Titles the main session of `live` from what the user `typed`, and returns the title, or
 * undefined and changes nothing when no title can be made of it (a prompt of only control
 * characters).
 */
export function titleSessionFrom(params: {
  live: LiveConversation;
  typed: string;
}): string | undefined {
  const { live, typed } = params;
  const title = conversationTitleOf(typed);

  if (title === undefined || !setMainSessionTitle({ live, title })) return undefined;

  return title;
}

/**
 * `stored` with its title source, and with the title its history gives when it has none yet: the
 * main session of `live` is titled too, and the source is `prompt`. One that has a title already
 * (made from a prompt or chosen by a user), or no user message to take one from, keeps its title.
 * Only conversations that are reopened are filled this way.
 */
export function withTitleFromHistory(params: {
  stored: StoredConversation;
  live: LiveConversation;
  messages: readonly HistoryMessage[];
}): StoredConversation & { titleSource: TitleSource } {
  const { stored, live, messages } = params;
  const titleSource = titleSourceOf(stored);

  // A conversation renamed while stored changed its index only: the stream is not written while no
  // process owns it. The index's user title wins over a different title the stream holds; the
  // session skips only an identical title, so that one is not written again.
  if (titleSource === 'user') setMainSessionTitle({ live, title: stored.title });

  if (titleSource !== 'default') return { ...stored, titleSource };

  const title = titleSessionFromHistory({ live, messages });

  if (title === undefined) return { ...stored, titleSource };

  return { ...stored, title, titleSource: 'prompt' };
}

/** Titles the main session of `live` from the first user message of `messages`, if there is one. */
export function titleSessionFromHistory(params: {
  live: LiveConversation;
  messages: readonly HistoryMessage[];
}): string | undefined {
  const typed = firstTypedText(params.messages);

  return typed === undefined ? undefined : titleSessionFrom({ live: params.live, typed });
}
