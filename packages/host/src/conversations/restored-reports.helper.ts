import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import {
  restoredReportNotices,
  storedOutcome,
  undeliveredAgents,
} from '@sheavly/loop/stream-agent/restored-reports.helper';
import { readBoundedHistory } from './bounded-history.helper.js';
import { MAX_OWED_REPORT_READS, RESTORED_HISTORY_LIMITS } from './conversations.constants.js';
import { tellProblem } from './conversations.utils.js';
import type { StoredChannelsProblem } from './conversations.types.js';
import type { StoredReport } from './restored-reports.types.js';
import {
  cutContinuedRuns,
  storedReportOfFailure,
  storedReportOfHistory,
} from './restored-reports.utils.js';

/**
 * The `agent-report` entries a reopened conversation owes its main session: a sub-agent that
 * ended, or was cut off, before its report reached `history`. The report of a completed one is
 * read back from that sub-agent's stored history (`finalReply`, the same text its task returned),
 * so nothing new is stored. One whose history is empty is reported `interrupted`; one whose history
 * proved damaged is reported `failed` with a text that says its report is lost; one whose history
 * could not be read, which proves nothing, gets no notice and stays owed for the next reopen. The
 * last two are told to `onProblem` by session. A history over the reopen's bounds counts as one
 * that could not be read, and so does any beyond `MAX_OWED_REPORT_READS` read from the store in
 * one reopen; one a reopen read already (`read`) is not read again. A sub-agent that was continued owes one report for
 * each run, so one with more runs stored than reports delivered (`cutContinuedRuns`) owes the
 * report of its latest run too, as an interrupted run's or as the completed one's read back. Only
 * direct children of the main session are owed: a deeper one reports to its own parent, whose
 * history is not restored. Appended after `history`, so it reaches the model once, at the next
 * prompt; a second reopen finds them in history and adds nothing.
 */
export async function owedAgentReports(params: {
  store: ConversationStore;
  id: ConversationId;
  resume: StoredLog;
  history: readonly HistoryMessage[];
  /** The reports each sub-agent that goes on is owed by its stored history (`reportsExpectedOf`). */
  expected?: ReadonlyMap<SessionId, number> | undefined;
  /** The histories this reopen read already, repaired: their reports are read from them, not again. */
  read?: ReadonlyMap<SessionId, readonly HistoryMessage[]> | undefined;
  /** The most histories read from the store for reports; the rest stay owed. */
  maxReads?: number | undefined;
  at: number;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<HistoryMessage[]> {
  const {
    store,
    id,
    resume,
    history,
    expected = new Map(),
    read = new Map<SessionId, readonly HistoryMessage[]>(),
    maxReads = MAX_OWED_REPORT_READS,
    at,
    onProblem,
  } = params;
  const main = resume.sessions.find(isMainSession);

  if (!main) return [];

  // The released ones too: a sub-agent is released as its notice enters the history, and a crash
  // can lose that write while keeping the release, which is exactly the report that is owed, for a
  // failed or limit-stopped one as much as for a completed one. Except one that ended interrupted:
  // a task cancelled on request (`control` cancel) is released with no notice by design, and the model
  // was told by the cancel itself, so its absence from the history is not a report owed.
  const releasedWithNotice = (resume.released ?? []).filter(
    (session) => session.state !== 'interrupted',
  );
  const agents = [
    ...undeliveredAgents({
      main: main.id,
      sessions: [...resume.sessions, ...releasedWithNotice],
      history,
    }),
    // A sub-agent continued after a report of it was delivered owes the report of its latest run.
    ...cutContinuedRuns({ main: main.id, sessions: resume.sessions, history, expected }),
  ].toSorted((first, second) => first.startedAt - second.startedAt);
  const reports = new Map<SessionId, string>();
  const damaged = new Set<SessionId>();
  const kept = new Set<SessionId>();

  let reads = 0;

  for (const agent of agents) {
    if (storedOutcome(agent) !== 'completed') continue;

    const known = read.get(agent.id);
    // A history past the cap is read no further: its report stays owed, as for a failed read.
    const stored = known
      ? storedReportOfHistory(known)
      : await storedReport({ store, id, session: agent.id, allowed: reads++ < maxReads });

    if (stored.kind === 'read') reports.set(agent.id, stored.report);

    if (stored.kind === 'damaged') damaged.add(agent.id);

    if (stored.kind === 'unreadable') kept.add(agent.id);

    tellUnreadable({ onProblem, id, session: agent.id, stored });
  }

  return restoredReportNotices({
    agents: agents.filter((agent) => !kept.has(agent.id)),
    reports,
    unreadable: damaged,
    history,
    at,
  });
}

/**
 * A completed sub-agent's stored history, as the report it owes (`StoredReport`). One sub-agent's
 * history that cannot be read must not stop the whole conversation from reopening, but what the
 * reopen then writes must be true: only a history the store proved damaged, or one with nothing in
 * it, gives a notice (`storedReportOfFailure`); any other failure leaves the report owed, since the
 * notice is stored in the main history and the next reopen would find it delivered. A history
 * over the reopen's bounds, and any past the number of reads allowed (`allowed` is false), is
 * left owed in the same way and never read whole.
 */
async function storedReport(params: {
  store: ConversationStore;
  id: ConversationId;
  session: SessionId;
  allowed: boolean;
}): Promise<StoredReport> {
  const { store, id, session, allowed } = params;

  if (!allowed) return { kind: 'unreadable' };

  try {
    const read = await readBoundedHistory({
      log: store.history({ id, session }),
      limits: RESTORED_HISTORY_LIMITS.each,
    });

    return read ? storedReportOfHistory(read.messages) : { kind: 'unreadable' };
  } catch (caughtError) {
    if (caughtError instanceof StoreError) return storedReportOfFailure(caughtError);

    throw caughtError;
  }
}

/** Tells the app, by the sub-agent's session and nothing else, that a report was lost or is still owed. */
function tellUnreadable(params: {
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  id: ConversationId;
  session: SessionId;
  stored: StoredReport;
}): void {
  const { onProblem, id, session, stored } = params;

  if (stored.kind === 'damaged') {
    tellProblem({ onProblem, problem: { id, kind: 'agent_report_lost', session } });
  }

  if (stored.kind === 'unreadable') {
    tellProblem({ onProblem, problem: { id, kind: 'agent_report_owed', session } });
  }
}
