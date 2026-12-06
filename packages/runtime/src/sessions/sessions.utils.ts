import type { AgentEvent, EntryEvent } from '@sheavly/protocol/event/event.types';
import { parentInboxText } from './sessions.prompt.js';
import type {
  InboxMessage,
  SessionInfo,
  SessionRef,
  SessionState,
} from '@sheavly/protocol/session/session.types';

/**
 * Who a session is, without its state: the main session's id, root and depth, or a sub-agent's
 * with the session and call that started it. What a run is handed to run as.
 */
export function refOf(session: SessionInfo): SessionRef {
  if (!('parentId' in session)) return { id: session.id, rootId: session.rootId, depth: 1 };

  const { id, parentId, startedByCall, rootId, depth } = session;

  return { id, parentId, startedByCall, rootId, depth };
}

/** How a queued message reads to the session receiving it. */
export function inboxText(message: InboxMessage): string {
  if (message.from === 'user') return message.content;

  return parentInboxText(message);
}

/** Whether a session in `state` is still open: running a prompt, or idle waiting for the next. */
export function isOpen(state: SessionState): boolean {
  return state === 'running' || state === 'idle';
}

/**
 * An event as the run feed carries it: `done` without its `messages`, which hold the whole history
 * so far and would make every copy of it grow with the square of a long conversation.
 */
export function toEntryEvent(event: AgentEvent): EntryEvent {
  if (event.type !== 'done') return event;

  const { messages: _history, ...done } = event;

  return done;
}
