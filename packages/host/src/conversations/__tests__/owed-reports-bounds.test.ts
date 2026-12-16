import { describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { recordReads } from '../../testing/recorded-reads.fake.js';
import { seedHistory } from '../../testing/seeded-history.fake.js';
import { MAX_RESTORED_AGENT_HISTORY_ENTRIES } from '../conversations.constants.js';
import type { StoredChannelsProblem } from '../conversations.types.js';
import { owedAgentReports } from '../restored-reports.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const MAIN = sessionIdSchema.parse('main');

const main: SessionInfo = {
  id: MAIN,
  rootId: MAIN,
  depth: 1,
  title: 'Main',
  state: 'idle',
  lastOutcome: 'completed',
  startedAt: 1,
};

/** A sub-agent that completed, whose report never reached the main history. */
const finished = (name: string, startedAt: number): SessionInfo => ({
  id: sessionIdSchema.parse(name),
  parentId: MAIN,
  startedByCall: callIdSchema.parse(`call-${name}`),
  rootId: MAIN,
  depth: 2,
  title: name,
  state: 'completed',
  lastOutcome: 'completed',
  startedAt,
  endedAt: startedAt + 1,
});

const asked = (text: string): HistoryMessage => ({ role: 'user', content: text, at: 1 });
const answered = (text: string): HistoryMessage => ({
  role: 'assistant',
  content: text,
  toolCalls: [],
  at: 2,
});

const seed = (params: {
  store: MemoryConversationStore;
  session: SessionId;
  entries: readonly HistoryMessage[];
}) => seedHistory({ ...params, id: ID });

/** The reports owed for `agents`, as the sessions they notice names and the report text each holds. */
async function owed(params: {
  store: MemoryConversationStore;
  agents: readonly SessionInfo[];
  read?: ReadonlyMap<SessionId, readonly HistoryMessage[]>;
  maxReads?: number;
}) {
  const problems: StoredChannelsProblem[] = [];
  const resume: StoredLog = {
    sessions: [main, ...params.agents],
    openNodes: new Map(),
    lastTokens: [],
  };
  const notices = await owedAgentReports({
    store: params.store,
    id: ID,
    resume,
    history: [],
    read: params.read,
    maxReads: params.maxReads,
    at: 9,
    onProblem: (problem) => problems.push(problem),
  });
  const reports = notices.flatMap((message) =>
    message.role === 'notice' && message.notice.kind === 'agent-report'
      ? [[message.notice.agent.id, message.notice.report] as const]
      : [],
  );

  return { reports, problems };
}

describe('the histories a reopen reads for the reports it owes', () => {
  it('does not read again a history the reopen read already: its report comes from what was read', async () => {
    const store = new MemoryConversationStore();
    const known = finished('known', 2);
    const fresh = finished('fresh', 4);

    await seed({ store, session: fresh.id, entries: [asked('go'), answered('fresh report')] });

    const reads = recordReads(store);
    const { reports } = await owed({
      store,
      agents: [known, fresh],
      read: new Map([[known.id, [asked('go'), answered('known report')]]]),
    });

    expect(reports).toEqual([
      [known.id, 'known report'],
      [fresh.id, 'fresh report'],
    ]);
    expect(reads).toEqual([fresh.id]);
  });

  it('treats a history over the bounds as one that could not be read: no notice, and the report stays owed', async () => {
    const store = new MemoryConversationStore();
    const long = finished('long', 2);
    const fine = finished('fine', 4);

    await seed({
      store,
      session: long.id,
      entries: Array.from({ length: MAX_RESTORED_AGENT_HISTORY_ENTRIES + 1 }, () => asked('x')),
    });
    await seed({ store, session: fine.id, entries: [asked('go'), answered('fine report')] });

    const { reports, problems } = await owed({ store, agents: [long, fine] });

    expect(reports).toEqual([[fine.id, 'fine report']]);
    expect(problems).toEqual([{ id: ID, kind: 'agent_report_owed', session: long.id }]);
  });

  it('reads at most maxReads histories from the store: the rest stay owed, told as owed, and are not read', async () => {
    const store = new MemoryConversationStore();
    const agents = [finished('one', 2), finished('two', 4), finished('three', 6)];

    for (const agent of agents) {
      await seed({
        store,
        session: agent.id,
        entries: [asked('go'), answered(`${agent.id} done`)],
      });
    }

    const reads = recordReads(store);
    const { reports, problems } = await owed({ store, agents, maxReads: 1 });

    expect(reports).toEqual([[agents[0]?.id, 'one done']]);
    expect(reads).toEqual(['one']);
    expect(problems).toEqual([
      { id: ID, kind: 'agent_report_owed', session: agents[1]?.id },
      { id: ID, kind: 'agent_report_owed', session: agents[2]?.id },
    ]);
  });
});
