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
 * `sessions` with every parent before the sessions it started, and otherwise in the order given: a
 * session already after its parent stays where it is, one before it follows its parent (and the
 * parent's own unplaced parents, found by walking up with a loop). A parent that is not among
 * `sessions`, or a chain that comes back on itself, ends the walk, so the result holds every
 * session once for each time it was given and never fails on odd data.
 */
export function parentsFirst(sessions: readonly SessionInfo[]): SessionInfo[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const placed = new Set<SessionInfo>();
  const ordered: SessionInfo[] = [];

  for (const session of sessions) {
    const chain: SessionInfo[] = [];

    for (
      let next: SessionInfo | undefined = session;
      next && !placed.has(next) && !chain.includes(next);
      next = 'parentId' in next ? byId.get(next.parentId) : undefined
    ) {
      chain.push(next);
    }

    for (const member of chain.toReversed()) {
      placed.add(member);
      ordered.push(member);
    }
  }

  return ordered;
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
