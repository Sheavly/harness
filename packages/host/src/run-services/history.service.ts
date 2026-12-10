import { readOnlyLogOf, sessionsUnder } from '@sheavly/runtime/sessions/history-sessions.utils';
import type { HistoryReader } from '@sheavly/runtime/sessions/session-scope.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { ScopeGuard } from './scope-guard.service.js';
import type { HistoryAccess } from './run-services.types.js';

/** The registry members a `HistoryScope` reads: which sessions exist, live and released, and whose. */
type SessionSource = Pick<SessionRegistry, 'list' | 'releasedSessions'>;

/**
 * `HistoryReader` for one extension: every method needs `history:read`. It answers for the session
 * each call names and the sessions started under it, live or released, and for nothing else, so a
 * session of another branch, an ancestor and one that never was read alike. What it hands out is
 * a log with `read` alone: the store, and the `append` of a log, stay with the host.
 */
export class HistoryScope implements HistoryReader {
  readonly #guard: ScopeGuard<'history'>;
  readonly #sessions: SessionSource;
  readonly #access: HistoryAccess;

  constructor(params: {
    guard: ScopeGuard<'history'>;
    sessions: SessionSource;
    access: HistoryAccess;
  }) {
    this.#guard = params.guard;
    this.#sessions = params.sessions;
    this.#access = params.access;
    Object.freeze(this);
  }

  sessions: HistoryReader['sessions'] = (sessionId) => {
    this.#guard.enter('sessions');

    return sessionsUnder({ registry: this.#sessions, root: sessionId });
  };

  log: HistoryReader['log'] = ({ sessionId, target }) => {
    this.#guard.enter('log');

    return readOnlyLogOf({
      registry: this.#sessions,
      sessionId,
      target,
      logOf: this.#access.logOf,
    });
  };
}
