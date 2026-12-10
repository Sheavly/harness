import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { readOnlyLogOf, sessionsUnder } from '@sheavly/runtime/sessions/history-sessions.utils';
import type { HistoryReader } from '@sheavly/runtime/sessions/session-scope.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';

/**
 * Test-only: the `history` run service over a real `SessionRegistry` and a store, with no grant
 * check: the sessions under the one a call names, and a read-only log of each. It reads through
 * the same functions the host's scope does (`sessionsUnder`, `readOnlyLogOf`), so what the tools'
 * tests show of the subtree rule is the rule the host applies. `logOf` is the store's log.
 */
export function registryHistory(params: {
  sessions: Pick<SessionRegistry, 'list' | 'releasedSessions'>;
  logOf: (params: { session: SessionId; main: boolean }) => HistoryLog;
}): HistoryReader {
  const { sessions, logOf } = params;

  return {
    sessions: (sessionId) => sessionsUnder({ registry: sessions, root: sessionId }),
    log: ({ sessionId, target }) => readOnlyLogOf({ registry: sessions, sessionId, target, logOf }),
  };
}
