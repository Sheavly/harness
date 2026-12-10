import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SessionRegistry } from './sessions.service.js';
import type { HistorySession } from './session-scope.types.js';

/** What is known of a session: who started it, when, and whether it is the main one. */
type Known = { parent: SessionId | undefined; startedAt: number; main: boolean };

/**
 * `root` and every session started under it at any depth, live or released, in the order they
 * started: the main session first on a tie, then by id, never by live or released, which changes
 * on a release, so a cursor taken before one keeps its place. Nothing for a session that never
 * was, and a session whose chain to `root` is broken is not under it.
 */
export function sessionsUnder(params: {
  registry: Pick<SessionRegistry, 'list' | 'releasedSessions'>;
  root: SessionId;
}): HistorySession[] {
  const known = knownSessions(params.registry);

  if (!known.has(params.root)) return [];

  return [...known]
    .filter(([id]) => isUnder({ id, root: params.root, known }))
    .map(([id, each]) => ({ id, main: each.main, startedAt: each.startedAt }))
    .sort(
      (a, b) =>
        a.startedAt - b.startedAt || Number(b.main) - Number(a.main) || a.id.localeCompare(b.id),
    );
}

/**
 * The log of `target` for reading only, when `target` is `sessionId` or was started under it, and
 * nothing for any other session. `logOf` is the store's log of a session (`main` for the
 * conversation's own); only `read` leaves this function, so no caller can append to it. It is the
 * one place a session is checked against the subtree before its log is opened, for the host's
 * scope and for the fakes that stand in for it.
 */
export function readOnlyLogOf(params: {
  registry: Pick<SessionRegistry, 'list' | 'releasedSessions'>;
  sessionId: SessionId;
  target: SessionId;
  logOf: (params: { session: SessionId; main: boolean }) => HistoryLog;
}): Pick<HistoryLog, 'read'> | undefined {
  const { registry, sessionId, target, logOf } = params;
  const found = sessionsUnder({ registry, root: sessionId }).find((each) => each.id === target);

  if (!found) return undefined;

  const log = logOf({ session: found.id, main: found.main });

  return { read: (from) => log.read(from) };
}

/** Every session of the registry, live and released, with its parent. */
function knownSessions(registry: Pick<SessionRegistry, 'list' | 'releasedSessions'>) {
  const known = new Map<SessionId, Known>();

  for (const session of registry.releasedSessions()) {
    known.set(session.id, { parent: session.parentId, startedAt: session.startedAt, main: false });
  }

  for (const session of registry.list()) {
    known.set(session.id, {
      parent: 'parentId' in session ? session.parentId : undefined,
      startedAt: session.startedAt,
      main: !('parentId' in session),
    });
  }

  return known;
}

function isUnder(params: {
  id: SessionId;
  root: SessionId;
  known: Map<SessionId, Known>;
}): boolean {
  const { root, known } = params;

  for (let at: SessionId | undefined = params.id; at !== undefined; at = known.get(at)?.parent) {
    if (at === root) return true;
  }

  return false;
}
