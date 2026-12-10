import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { finalReply } from '@sheavly/tools/sub-agent/sub-agent.utils';
import type { StoredReport, SubAgentInfo } from './restored-reports.types.js';

/** The report a completed sub-agent's history holds: its final reply, or `empty` when it holds nothing. */
export function storedReportOfHistory(messages: readonly HistoryMessage[]): StoredReport {
  if (messages.length === 0) return { kind: 'empty' };

  return { kind: 'read', report: finalReply(messages) };
}

/**
 * What a `StoreError` from reading a sub-agent's history says of the report it owes. Only a read
 * that proved the file damaged (`damaged`: a line that is not JSON or not a record, a line past the
 * cap, a `seq` that skips) is `damaged`: the same file reads the same way next time, so a notice
 * that says its report is lost is true. Every other store failure proves nothing about the file, so
 * the report stays owed and is tried again at the next reopen: `failed` without `damaged` (the disk
 * refused the read: EIO, EACCES, a folder where the file is), `out_of_order`, `invalid`,
 * `cursor_out_of_range` and `quota` (refusals of an append or a cursor, never raised by a read of
 * a whole history, so not evidence about the file) and `not_found` (the conversation is gone or not
 * yet kept, not a sub-agent that wrote nothing).
 */
export function storedReportOfFailure(error: StoreError): StoredReport {
  if (error.reason === 'failed' && error.damaged) return { kind: 'damaged' };

  return { kind: 'unreadable' };
}

/**
 * How many reports of each sub-agent `history` already tells the model: one for each notice that
 * names its session, an `agent-report` or the `task-finished` of the task that ran it, alone or in
 * a group. Every run of a sub-agent is a task of its own with its own notice, so this counts the
 * reports of its runs.
 */
export function deliveredRunsOf(history: readonly HistoryMessage[]): Map<SessionId, number> {
  const delivered = new Map<SessionId, number>();

  for (const message of history) {
    if (message.role !== 'notice') continue;

    const { notice } = message;

    for (const member of notice.kind === 'tasks-finished' ? notice.notices : [notice]) {
      const session = reportedSession(member);

      if (session !== undefined) delivered.set(session, (delivered.get(session) ?? 0) + 1);
    }
  }

  return delivered;
}

/** The sub-agent session a notice reports on, if it is the report of one. */
function reportedSession(notice: Extract<HistoryMessage, { role: 'notice' }>['notice']) {
  if (notice.kind === 'agent-report') return notice.agent.id;

  return notice.kind === 'task-finished' ? notice.task.agentSessionId : undefined;
}

/**
 * The sub-agents of `main` still open that were continued after a report of theirs reached
 * `history`, and whose latest run's report did not: more reports expected by their stored history
 * (`expected`, `reportsExpectedOf`) than delivered. A sub-agent with no report delivered at all is
 * the loop's (`undeliveredAgents`), so this is the gap it leaves: a run cut off, or finished too
 * late for its notice to be kept, after an earlier run was reported. A sub-agent whose history
 * has no run counted is left alone.
 */
export function cutContinuedRuns(params: {
  main: SessionId;
  sessions: readonly SessionInfo[];
  history: readonly HistoryMessage[];
  expected: ReadonlyMap<SessionId, number>;
}): SubAgentInfo[] {
  const { main, sessions, history, expected } = params;
  const delivered = deliveredRunsOf(history);

  return sessions.filter(
    (session): session is SubAgentInfo =>
      'parentId' in session &&
      session.parentId === main &&
      (session.state === 'idle' || session.state === 'running') &&
      (delivered.get(session.id) ?? 0) > 0 &&
      (expected.get(session.id) ?? 0) > (delivered.get(session.id) ?? 0),
  );
}
