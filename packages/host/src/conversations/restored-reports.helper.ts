import { StoreError } from '@sheavly/core/errors/store.errors';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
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
import { tellProblem } from './conversations.utils.js';
import type { StoredChannelsProblem } from './conversations.types.js';
import type { StoredReport } from './restored-reports.types.js';
import { storedReportOfFailure, storedReportOfHistory } from './restored-reports.utils.js';

/**
 * The `agent-report` entries a reopened conversation owes its main session: a sub-agent that
 * ended, or was cut off, before its report reached `history`. The report of a completed one is
 * read back from that sub-agent's stored history (`finalReply`, the same text its task returned),
 * so nothing new is stored. One whose history is empty is reported `interrupted`; one whose history
 * proved damaged is reported `failed` with a text that says its report is lost; one whose history
 * could not be read, which proves nothing, gets no notice and stays owed for the next reopen. The
 * last two are told to `onProblem` by session. Only direct children of the main session are owed: a deeper one reports to its own parent, whose
 * history is not restored. Appended after `history`, so it reaches the model once, at the next
 * prompt; a second reopen finds them in history and adds nothing.
 */
export async function owedAgentReports(params: {
  store: ConversationStore;
  id: ConversationId;
  resume: StoredLog;
  history: readonly HistoryMessage[];
  at: number;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<HistoryMessage[]> {
  const { store, id, resume, history, at, onProblem } = params;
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
  const agents = undeliveredAgents({
    main: main.id,
    sessions: [...resume.sessions, ...releasedWithNotice],
    history,
  });
  const reports = new Map<SessionId, string>();
  const damaged = new Set<SessionId>();
  const kept = new Set<SessionId>();

  for (const agent of agents) {
    if (storedOutcome(agent) !== 'completed') continue;

    const stored = await storedReport({ store, id, session: agent.id });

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
 * notice is stored in the main history and the next reopen would find it delivered.
 */
async function storedReport(params: {
  store: ConversationStore;
  id: ConversationId;
  session: SessionId;
}): Promise<StoredReport> {
  const { store, id, session } = params;

  try {
    return storedReportOfHistory(await readHistoryEntries(store.history({ id, session })));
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
