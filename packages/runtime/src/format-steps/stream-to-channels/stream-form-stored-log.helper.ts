import { StoreError } from '@sheavly/core/errors/store.errors';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { LastTokens } from '../../sessions/last-tokens.service.js';
import { MessageContexts } from '../../sessions/message-contexts.service.js';
import type { SessionUpdate, StoredLog } from '../../sessions/sessions.types.js';
import type { LegacyStreamEntry } from './stream-form.types.js';

/**
 * Keeps the session a stored update is about as its last update left it. A released session is no
 * longer a live one: it moves to `released`, as it left the registry in process.
 */
function keepSession(params: {
  update: SessionUpdate;
  sessions: Map<SessionId, SessionInfo>;
  released: Map<SessionId, SessionInfo>;
}): void {
  const { update, sessions, released } = params;
  const { session } = update;

  if (update.type !== 'session_released') {
    sessions.set(session.id, session);

    return;
  }

  sessions.delete(session.id);
  released.set(session.id, session);
}

/**
 * Moves the sessions whose parent was released to `released` too. Releasing a session announces
 * it first and the sub-agents under it after, so a crash between those writes leaves a live child
 * under a released parent, which cannot be put back: it is released as the registry meant it.
 * `sessions` is in the order they started, so a parent is settled before its children.
 */
function releaseOrphans(params: {
  sessions: Map<SessionId, SessionInfo>;
  released: Map<SessionId, SessionInfo>;
}): void {
  const { sessions, released } = params;

  for (const session of [...sessions.values()]) {
    if (!('parentId' in session) || !released.has(session.parentId)) continue;

    sessions.delete(session.id);
    released.set(session.id, session);
  }
}

/**
 * What a registry needs to carry on a conversation that was stored in the earlier form, read from
 * its stream: each session as its last update left it, sub-agents included, what each last
 * reported and answered. Reads every entry once, in order; a gap means a write was lost, so it
 * throws a `StoreError` instead of resuming a conversation with a hole in it.
 */
export async function readStoredLog(entries: AsyncIterable<LegacyStreamEntry>): Promise<StoredLog> {
  const sessions = new Map<SessionId, SessionInfo>();
  const released = new Map<SessionId, SessionInfo>();
  const lastTokens = new LastTokens();
  const messageContexts = new MessageContexts();
  let next = 0;

  for await (const entry of entries) {
    if (entry.seq !== next) {
      throw new StoreError({
        reason: 'failed',
        message: `Stored entries skip from ${String(next)} to ${String(entry.seq)}`,
      });
    }

    next++;
    if (entry.kind === 'update') keepSession({ update: entry.update, sessions, released });
    if (entry.kind === 'event') lastTokens.observe(entry);

    if (entry.messageId) {
      messageContexts.set({ sessionId: entry.sessionId, messageId: entry.messageId });
    }
  }

  releaseOrphans({ sessions, released });

  return {
    sessions: [...sessions.values()],
    ...(released.size > 0 && { released: [...released.values()] }),
    // The stream has no nodes, so no session goes on from it.
    openNodes: new Map(),
    lastTokens: lastTokens.entries(),
    ...(messageContexts.snapshot.length > 0 && { messageContexts: messageContexts.snapshot }),
  };
}
