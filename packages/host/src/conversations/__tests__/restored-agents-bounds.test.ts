import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { MAX_SCOPE_CHILDREN } from '../../run-services/run-services.constants.js';
import { recordReads } from '../../testing/recorded-reads.fake.js';
import { seedHistory } from '../../testing/seeded-history.fake.js';
import {
  MAX_RESTORED_AGENT_HISTORY_BYTES,
  MAX_RESTORED_AGENT_HISTORY_ENTRIES,
  RESTORED_HISTORY_LIMITS,
} from '../conversations.constants.js';
import type { RestoredHistoryLimits, StoredChannelsProblem } from '../conversations.types.js';
import { readRestoredAgentHistories, withoutUnder } from '../restored-agents.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');
const MAIN = sessionIdSchema.parse('main');
const session = (name: string): SessionId => sessionIdSchema.parse(name);

const main: SessionInfo = {
  id: MAIN,
  rootId: MAIN,
  depth: 1,
  title: 'Main',
  state: 'idle',
  lastOutcome: 'completed',
  startedAt: 1,
};

const agent = (name: string, parent: SessionId = MAIN): SessionInfo => ({
  id: session(name),
  parentId: parent,
  startedByCall: callIdSchema.parse(`call-${name}`),
  rootId: MAIN,
  depth: parent === MAIN ? 2 : 3,
  title: name,
  state: 'idle',
  lastOutcome: 'completed',
  startedAt: 2,
});

const note = (content: string): HistoryMessage => ({ role: 'user', content, at: 1 });

/** The log of the sessions `agents`, every one a candidate for revival. */
function logOf(agents: readonly SessionInfo[]): StoredLog {
  return {
    sessions: [main, ...agents],
    lastTokens: [],
    openNodes: new Map([
      [MAIN, nodeIdSchema.parse('a1')],
      ...agents.map((each, index) => [each.id, nodeIdSchema.parse(`a${index + 2}`)] as const),
    ]),
  };
}

const seed = (params: {
  store: MemoryConversationStore;
  session: SessionId;
  entries: readonly HistoryMessage[];
}) => seedHistory({ ...params, id: ID });

/** Stores a one-entry history for each of `agents`. */
async function seedTasks(store: MemoryConversationStore, agents: readonly SessionInfo[]) {
  for (const each of agents) await seed({ store, session: each.id, entries: [note('task')] });
}

async function readAll(params: {
  store: MemoryConversationStore;
  resume: StoredLog;
  limits?: RestoredHistoryLimits;
}) {
  const problems: StoredChannelsProblem[] = [];
  const result = await readRestoredAgentHistories({
    store: params.store,
    id: ID,
    resume: params.resume,
    at: 5,
    onProblem: (problem) => problems.push(problem),
    limits: params.limits,
  });

  return { ...result, problems };
}

/** Only `kept` was gone on with, next to the main agent, and only `unreadable` was told. */
function expectOnlyKept(params: {
  agents: readonly { session: SessionId }[];
  resume: StoredLog;
  problems: readonly StoredChannelsProblem[];
  kept: SessionInfo;
  unreadable: SessionInfo;
}) {
  const { agents, resume, problems, kept, unreadable } = params;

  expect(agents.map(({ session: id }) => id)).toEqual([kept.id]);
  expect([...(resume.openNodes?.keys() ?? [])]).toEqual([MAIN, kept.id]);
  expect(problems).toEqual([{ id: ID, kind: 'agent_history_unreadable', session: unreadable.id }]);
}

describe('the histories a reopen reads for the sub-agents it goes on with', () => {
  it('revives at most MAX_SCOPE_CHILDREN, parents first, reads only those, and nothing under the rest', async () => {
    const store = new MemoryConversationStore();
    const first = Array.from({ length: MAX_SCOPE_CHILDREN }, (_, index) =>
      agent(`agent-${String(index)}`),
    );
    const over = agent('over');
    const under = agent('under', over.id);

    await seedTasks(store, [...first, over, under]);

    const { agents, resume, problems } = await readAll({
      store,
      resume: logOf([...first, over, under]),
    });

    expect(agents.map(({ session: id }) => id)).toEqual(first.map(({ id }) => id));
    expect(resume.openNodes?.has(over.id)).toBe(false);
    expect(resume.openNodes?.has(under.id)).toBe(false);
    expect(resume.openNodes?.size).toBe(MAX_SCOPE_CHILDREN + 1);
    expect(problems).toEqual([]);
  });

  it('does not read the history of a sub-agent past the bound', async () => {
    const store = new MemoryConversationStore();
    const reads = recordReads(store);
    const many = Array.from({ length: MAX_SCOPE_CHILDREN + 1 }, (_, index) =>
      agent(`agent-${String(index)}`),
    );

    await seedTasks(store, many);
    reads.length = 0;
    await readAll({ store, resume: logOf(many) });

    expect(reads).toHaveLength(MAX_SCOPE_CHILDREN);
    expect(reads).not.toContain(`agent-${String(MAX_SCOPE_CHILDREN)}`);
  });

  it('treats a history with more entries than the cap as unreadable: not revived, nor anything under it', async () => {
    const store = new MemoryConversationStore();
    const long = agent('long');
    const child = agent('child', long.id);
    const fine = agent('fine');
    const entries = Array.from({ length: MAX_RESTORED_AGENT_HISTORY_ENTRIES + 1 }, () => note('x'));

    await seed({ store, session: long.id, entries });
    await seedTasks(store, [child, fine]);

    expectOnlyKept({
      ...(await readAll({ store, resume: logOf([long, child, fine]) })),
      kept: fine,
      unreadable: long,
    });
  });

  it('keeps a history of exactly the cap in entries', async () => {
    const store = new MemoryConversationStore();
    const full = agent('full');

    await seed({
      store,
      session: full.id,
      entries: Array.from({ length: MAX_RESTORED_AGENT_HISTORY_ENTRIES }, () => note('x')),
    });

    const { agents } = await readAll({ store, resume: logOf([full]) });

    expect(agents).toHaveLength(1);
  });

  it('puts a parent before its children whatever the stored order: a grandchild listed first is past the bound with its parent', async () => {
    const store = new MemoryConversationStore();
    const top = Array.from({ length: MAX_SCOPE_CHILDREN }, (_, index) =>
      agent(`agent-${String(index)}`),
    );
    const over = agent('over');
    const grand = agent('grand', over.id);
    const stored = [grand, ...top, over];

    await seedTasks(store, stored);

    const { agents, resume } = await readAll({ store, resume: logOf(stored) });

    expect(agents.map(({ session: id }) => id)).toEqual(top.map(({ id }) => id));
    expect(resume.openNodes?.has(grand.id)).toBe(false);
    expect(resume.openNodes?.has(over.id)).toBe(false);
  });

  it('drops everything under an unreadable parent whatever the stored order: a grandchild listed before it, and one under that', async () => {
    const store = new MemoryConversationStore();
    const bad = agent('bad');
    const child = agent('child', bad.id);
    const grand = agent('grand', child.id);
    const fine = agent('fine');
    const stored = [grand, child, bad, fine];

    await seed({ store, session: bad.id, entries: [note('1'), note('2'), note('3')] });

    await seedTasks(store, [grand, child, fine]);

    expectOnlyKept({
      ...(await readAll({
        store,
        resume: logOf(stored),
        limits: { ...RESTORED_HISTORY_LIMITS, each: { entries: 2, bytes: 1_000_000 } },
      })),
      kept: fine,
      unreadable: bad,
    });
  });

  it('drops everything under a dropped session at any depth, whatever order the sessions are stored in', () => {
    const bad = agent('bad');
    const child = agent('child', bad.id);
    const grand = agent('grand', child.id);
    const fine = agent('fine');
    const { openNodes, sessions } = logOf([grand, child, bad, fine]);

    expect([
      ...withoutUnder({
        openNodes: openNodes ?? new Map(),
        sessions,
        unreadable: new Set([bad.id]),
      }).keys(),
    ]).toEqual([MAIN, fine.id]);
  });

  it('stops reading once the histories together pass the total entries: the rest, and what is under them, are not revived or read', async () => {
    const store = new MemoryConversationStore();
    const [first, second, third] = [agent('first'), agent('second'), agent('third')];
    const below = agent('below', second.id);

    for (const each of [first, second]) {
      await seed({ store, session: each.id, entries: [note('1'), note('2'), note('3')] });
    }

    await seedTasks(store, [third, below]);

    const reads = recordReads(store);
    const { agents, resume, problems } = await readAll({
      store,
      resume: logOf([first, second, third, below]),
      limits: { each: { entries: 10, bytes: 1_000_000 }, total: { entries: 5, bytes: 1_000_000 } },
    });

    expect(agents.map(({ session: id }) => id)).toEqual([first.id]);
    expect([...(resume.openNodes?.keys() ?? [])]).toEqual([MAIN, first.id]);
    // The third would fit, but the budget is spent: it is not read.
    expect(reads).toEqual([first.id, second.id]);
    expect(problems.map(({ kind }) => kind)).toEqual([
      'agent_history_unreadable',
      'agent_history_unreadable',
    ]);
  });

  it('stops reading once the histories together pass the total bytes', async () => {
    const store = new MemoryConversationStore();
    const [first, second] = [agent('first'), agent('second')];
    const one = Buffer.byteLength(JSON.stringify(note('task')));

    await seedTasks(store, [first, second]);

    const { agents, problems } = await readAll({
      store,
      resume: logOf([first, second]),
      limits: { each: { entries: 10, bytes: 1_000_000 }, total: { entries: 100, bytes: one + 1 } },
    });

    expect(agents.map(({ session: id }) => id)).toEqual([first.id]);
    expect(problems).toEqual([{ id: ID, kind: 'agent_history_unreadable', session: second.id }]);
  });

  it('measures real bytes, not characters: a history of multi-byte text over the cap in bytes is unreadable', async () => {
    const store = new MemoryConversationStore();
    const wide = agent('wide');
    const entry = note('é'.repeat(30));
    const characters = JSON.stringify(entry).length;

    await seed({ store, session: wide.id, entries: [entry] });

    const { agents } = await readAll({
      store,
      resume: logOf([wide]),
      limits: { ...RESTORED_HISTORY_LIMITS, each: { entries: 10, bytes: characters + 1 } },
    });

    expect(agents).toEqual([]);
  });

  it('treats a history over the byte cap as unreadable, even with few entries', async () => {
    const store = new MemoryConversationStore();
    const heavy = agent('heavy');
    const fine = agent('fine');

    await seed({
      store,
      session: heavy.id,
      entries: [note('x'.repeat(MAX_RESTORED_AGENT_HISTORY_BYTES + 1))],
    });
    await seedTasks(store, [fine]);

    const { agents, problems } = await readAll({ store, resume: logOf([heavy, fine]) });

    expect(agents.map(({ session: id }) => id)).toEqual([fine.id]);
    expect(problems).toEqual([{ id: ID, kind: 'agent_history_unreadable', session: heavy.id }]);
  });
});
