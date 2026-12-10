import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import { NodeError } from '../errors/nodes.errors.js';
import { SessionError } from '../errors/sessions.errors.js';
import type { ReleasedSessions } from './released-sessions.service.js';
import type { SessionNodes } from './session-nodes.service.js';
import type { SessionUpdate } from './sessions.types.js';
import { isOpen, parentsFirst } from './sessions.utils.js';

/**
 * Puts back the sessions a stored conversation had, as their last update left them. One that was
 * open when the process ended did not finish. The sessions in `openNodes` go on, under the node id
 * each had: idle, ready for the next prompt (a run that was still going comes back as `interrupted`),
 * the main session and a sub-agent alike. Any other open sub-agent is closed for good: it ends as
 * its last run did, or as `lost` (it reads as `interrupted`, the nearest state a session has) when
 * it was running; a main session no node says it was goes idle under a new node. Each change is passed to
 * `emit`, so it is in the stream and in the store. Returns the sub-agents that go on, parents first.
 * It never throws for what the stored data holds: a session the registry refuses is not put back,
 * nor is anything under it (`restoreOne`).
 */
export function restoreSessions(params: {
  stored: readonly SessionInfo[];
  /** The sessions released before the process ended: recorded as released, not made live. */
  released: { into: ReleasedSessions; sessions: readonly SessionInfo[] };
  /** The sessions to go on with and their nodes (`StoredLog.openNodes`); none: every open one ends. */
  openNodes?: ReadonlyMap<SessionId, NodeId> | undefined;
  sessions: SessionNodes;
  emit: (update: SessionUpdate) => void;
}): SessionInfo[] {
  const { stored, openNodes, sessions, emit } = params;
  const changed: { id: SessionId; update: 'session_idle' | 'session_ended' }[] = [];
  const goingOn: SessionId[] = [];
  const underOwnId = new Set<SessionId>();

  for (const session of params.released.sessions) params.released.into.record(session);

  // Parents before children, whatever order they are stored in, and the order sessions started in
  // otherwise. A session that cannot be put back, a child whose parent was not stored or not put
  // back included, is left out (`restoreOne`).
  for (const session of parentsFirst(stored)) {
    const restored = restoreOne({
      sessions,
      session,
      nodeId: openNodes?.get(session.id),
      underOwnId,
    });

    if (!restored) continue;

    if (restored.update) changed.push({ id: session.id, update: restored.update });
    if (restored.goesOn) goingOn.push(session.id);
  }

  for (const { id, update } of changed) {
    const session = sessions.get(id);

    if (session) emit({ type: update, session });
  }

  return goingOn.flatMap((id) => sessions.get(id) ?? []);
}

/** What putting a session back says to announce; none for one that changed nothing. */
type RestoredUpdate = 'session_idle' | 'session_ended' | undefined;

/**
 * Puts back one session: one with a `nodeId` goes on under it, idle, and so does a main session
 * with none (under a new node, as a conversation stored by an earlier release has it); any other
 * sub-agent does not (`restoreAsEnded`). The same when its id cannot be kept: the registry refuses
 * it, or the session hangs from one that got a new node. A session the registry or the session
 * table refuses altogether (`SessionError`, `NodeError`: its parent is not back, no node is left
 * to make, its pieces contradict each other) is not put back, and neither is anything under it:
 * an odd stored tree never stops a reopen, and anything else thrown is a bug and is rethrown.
 * Returns what its restoring needs announced and whether it is a sub-agent that goes on, or
 * nothing for a session that was not put back.
 */
function restoreOne(params: {
  sessions: SessionNodes;
  session: SessionInfo;
  nodeId: NodeId | undefined;
  /** The sessions already put back under their stored node id. */
  underOwnId: Set<SessionId>;
}): { update: RestoredUpdate; goesOn: boolean } | undefined {
  const { sessions, session, nodeId, underOwnId } = params;
  const idle = idleRestored(session);
  const idleUpdate = idle.changed ? ('session_idle' as const) : undefined;
  const keepsId =
    nodeId !== undefined &&
    (!('parentId' in session) || underOwnId.has(session.parentId)) &&
    settled(() => sessions.restore({ session: idle.session, nodeId })) !== undefined;

  if (keepsId) {
    underOwnId.add(session.id);

    return { update: idleUpdate, goesOn: !isMainSession(session) };
  }

  // No id to go on under, or one that was refused: as a session that does not go on.
  const put = settled(() =>
    restoreWithoutId({ sessions, session, idle: { session: idle.session, update: idleUpdate } }),
  );

  return put && { update: put.update, goesOn: false };
}

/**
 * Runs `act`, which puts a session back, and returns what it returned, or nothing when the session
 * table or the node registry refused it (`SessionError`, `NodeError`: neither changes anything
 * before it refuses). Any other error is not about the stored data and is thrown.
 */
function settled<T>(act: () => T): T | undefined {
  try {
    return act();
  } catch (caughtError) {
    if (caughtError instanceof SessionError || caughtError instanceof NodeError) return undefined;

    throw caughtError;
  }
}

/**
 * Puts a session back under a node of its own making: a main session, idle (`idle`: it as it
 * comes back, and the update that says so), a sub-agent as it ended (`restoreAsEnded`).
 */
function restoreWithoutId(params: {
  sessions: SessionNodes;
  session: SessionInfo;
  idle: { session: SessionInfo; update: RestoredUpdate };
}): { update: RestoredUpdate } {
  const { sessions, session, idle } = params;

  if (!isMainSession(session)) return { update: restoreAsEnded({ sessions, session }) };

  sessions.restore({ session: idle.session });

  return { update: idle.update };
}

/**
 * Puts back a sub-agent that does not go on: one that ended as it ended, one still open closed
 * (`closeRestoredAgent`). Returns the update the closing needs announced, none for one that had
 * ended already.
 */
function restoreAsEnded(params: {
  sessions: SessionNodes;
  session: SessionInfo;
}): 'session_ended' | undefined {
  const { sessions, session } = params;

  if (!isOpen(session.state)) {
    sessions.restore({ session });

    return undefined;
  }

  sessions.restore({ session: { ...session, state: 'running' } });
  closeRestoredAgent({ sessions, session });

  return 'session_ended';
}

/**
 * Closes a sub-agent that was open when the process ended. One that was idle had finished its run
 * and stayed open for another: it ends as that run ended (`lastOutcome`), so a report it still owes
 * is a completed one's and reads back from its history. One that was still running was cut off: it
 * is lost, and reads as `interrupted`.
 */
function closeRestoredAgent(params: { sessions: SessionNodes; session: SessionInfo }): void {
  const { sessions, session } = params;

  if (session.state === 'idle' && session.lastOutcome !== undefined) {
    sessions.end({ id: session.id, state: session.lastOutcome });

    return;
  }

  sessions.lose(session.id);
}

/**
 * A restored session that goes on takes the next prompt: idle, whether it was closed (a main
 * session) or cut off. A run that was still going did not finish, and neither did an idle one that
 * names no outcome (idle needs one): both come back `interrupted`; one that ended keeps how it did.
 */
function idleRestored(session: SessionInfo): { session: SessionInfo; changed: boolean } {
  if (session.state === 'idle' && session.lastOutcome !== undefined) {
    return { session, changed: false };
  }

  const { endedAt: _ended, ...open } = session;
  const cutOff = session.state === 'running' || session.state === 'idle';

  return {
    session: {
      ...open,
      state: 'idle',
      ...(cutOff && { lastOutcome: 'interrupted' as const }),
    },
    changed: true,
  };
}
