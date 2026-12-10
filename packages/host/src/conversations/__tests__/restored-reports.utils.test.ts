import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { historyMessageSchema } from '@sheavly/protocol/history/history.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { INTERRUPTED_CALL } from '../conversations.constants.js';
import { reportsExpectedOf } from '../restored-expected.helper.js';
import {
  cutContinuedRuns,
  deliveredRunsOf,
  storedReportOfFailure,
  storedReportOfHistory,
} from '../restored-reports.utils.js';

const history: HistoryMessage[] = [
  { role: 'user', content: 'task', at: 1 },
  { role: 'assistant', content: 'the findings', toolCalls: [], at: 2 },
];

describe('storedReportOfHistory', () => {
  it('is the final reply of a history that holds entries, and empty for one that holds none', () => {
    expect(storedReportOfHistory(history)).toEqual({ kind: 'read', report: 'the findings' });
    expect(storedReportOfHistory([])).toEqual({ kind: 'empty' });
  });
});

const MAIN = sessionIdSchema.parse('main');
const AGENT = sessionIdSchema.parse('agent');
const task = (content: string): HistoryMessage => ({
  role: 'user',
  id: messageIdSchema.parse(`00000000-0000-4000-8000-${content.padStart(12, '0')}`),
  content,
  at: 1,
});
const reply = (content: string): HistoryMessage => ({
  role: 'assistant',
  content,
  toolCalls: [],
  at: 2,
});
const toolCall: HistoryMessage = {
  role: 'assistant',
  content: '',
  toolCalls: [{ id: callIdSchema.parse('c1'), name: 'read_file', input: {} }],
  at: 2,
};
const toolResult: HistoryMessage = {
  role: 'tool',
  toolCallId: callIdSchema.parse('c1'),
  content: 'ok',
  isError: false,
  at: 3,
};

const stoppedResult: HistoryMessage = {
  role: 'tool',
  toolCallId: callIdSchema.parse('c1'),
  content: 'Interrupted by the user before this tool finished.',
  isError: true,
  at: 3,
};
const restartResult: HistoryMessage = {
  role: 'tool',
  toolCallId: callIdSchema.parse('c1'),
  content: INTERRUPTED_CALL,
  isError: true,
  at: 3,
};

const agentInfo = {
  id: AGENT,
  parentId: MAIN,
  startedByCall: callIdSchema.parse('call-agent'),
  rootId: MAIN,
  depth: 2,
  title: 'Agent',
  startedAt: 1,
} as const;

/** An `agent-report` notice of the sub-agent, as the loop writes it when a run's report is delivered. */
const reported = (): HistoryMessage =>
  historyMessageSchema.parse({
    role: 'notice',
    at: 5,
    notice: {
      kind: 'agent-report',
      outcome: 'completed',
      report: 'r',
      context: { reason: 'wait', startedAt: 1, durationMs: 1, userMessagesSinceStart: 0 },
      agent: { ...agentInfo, state: 'idle', lastOutcome: 'completed' },
    },
  });

describe('reportsExpectedOf', () => {
  it('is one for each run that completed, which ends in a final reply', () => {
    expect(reportsExpectedOf([task('a'), toolCall, toolResult, reply('done')])).toBe(1);
    expect(reportsExpectedOf([task('a'), reply('one'), task('b'), reply('two')])).toBe(2);
  });

  it('adds one for a latest run that was cut off, which ends in anything but a final reply', () => {
    expect(reportsExpectedOf([task('a'), reply('one'), task('b')])).toBe(2);
    expect(reportsExpectedOf([task('a'), reply('one'), task('b'), toolCall])).toBe(2);
    expect(reportsExpectedOf([task('a')])).toBe(1);
  });

  it('owes nothing for a run a correction interrupted, which the next run replaced', () => {
    // The first run stopped at a tool call the loop cut short; the correction started the second.
    expect(reportsExpectedOf([task('a'), toolCall, stoppedResult, task('b'), reply('done')])).toBe(
      1,
    );
  });

  it('owes a report for an earlier run the process ending cut off, then continued', () => {
    // Cut at a call the reopen gave its own placeholder, or between calls with no placeholder.
    expect(reportsExpectedOf([task('a'), toolCall, restartResult, task('b'), reply('done')])).toBe(
      2,
    );
    expect(reportsExpectedOf([task('a'), toolCall, toolResult, task('b'), reply('done')])).toBe(2);
  });

  it('owes the second cut run after cut, owed, continue, cut again', () => {
    const afterTwoCuts = [task('a'), toolCall, restartResult, task('b'), toolCall, restartResult];
    // Run one's interrupted notice was delivered at the first reopen; run two's is still owed.
    const expected = reportsExpectedOf(afterTwoCuts);
    const delivered = deliveredRunsOf([reported()]).get(AGENT) ?? 0;

    expect(expected).toBe(2);
    expect(expected).toBeGreaterThan(delivered);
  });

  it('starts a run only at a message with an id: a steering message starts none', () => {
    const steering: HistoryMessage = { role: 'user', content: 'also', at: 3 };

    expect(reportsExpectedOf([task('a'), steering, reply('done')])).toBe(1);
    expect(reportsExpectedOf([])).toBe(0);
    expect(reportsExpectedOf([steering])).toBe(0);
  });
});

describe('deliveredRunsOf', () => {
  it('counts a report for each notice that names the sub-agent, alone or in a group', () => {
    const grouped = historyMessageSchema.parse({
      role: 'notice',
      at: 6,
      notice: {
        kind: 'tasks-finished',
        reason: 'wait',
        context: { reason: 'wait', startedAt: 1, durationMs: 1, userMessagesSinceStart: 0 },
        notices: [
          {
            kind: 'agent-report',
            outcome: 'completed',
            report: 'r2',
            context: { reason: 'wait', startedAt: 1, durationMs: 1, userMessagesSinceStart: 0 },
            agent: { ...agentInfo, state: 'idle', lastOutcome: 'completed' },
          },
        ],
      },
    });

    expect(deliveredRunsOf([reported(), grouped, task('a')]).get(AGENT)).toBe(2);
    expect(deliveredRunsOf([task('a')]).size).toBe(0);
  });
});

describe('cutContinuedRuns', () => {
  const sessions = [
    { id: MAIN, rootId: MAIN, depth: 1, title: 'Main', state: 'idle', startedAt: 1 },
    { ...agentInfo, state: 'idle', lastOutcome: 'completed' },
  ] as const;
  const owedBy = (params: { history: HistoryMessage[]; expected: number }) =>
    cutContinuedRuns({
      main: MAIN,
      sessions,
      history: params.history,
      expected: new Map([[AGENT, params.expected]]),
    }).map(({ id }) => id);

  it('is the sub-agent whose history expects more reports than were delivered, after one was', () => {
    expect(owedBy({ history: [reported()], expected: 2 })).toEqual([AGENT]);
  });

  it('is none when every report expected was delivered, or none was: the loop owes that one', () => {
    expect(owedBy({ history: [reported()], expected: 1 })).toEqual([]);
    expect(owedBy({ history: [], expected: 2 })).toEqual([]);
  });

  it('is none for a sub-agent that ended: only an open one can have a run cut off', () => {
    const ended = [sessions[0], { ...agentInfo, state: 'completed', endedAt: 3 }] as const;

    expect(
      cutContinuedRuns({
        main: MAIN,
        sessions: ended,
        history: [reported()],
        expected: new Map([[AGENT, 2]]),
      }),
    ).toEqual([]);
  });
});

describe('storedReportOfFailure', () => {
  it('is damaged only for a failure the store proved is the file’s', () => {
    expect(
      storedReportOfFailure(new StoreError({ reason: 'failed', message: 'x', damaged: true })),
    ).toEqual({ kind: 'damaged' });
  });

  // `failed` is a read the disk refused; the rest are refusals of an append, a cursor or a limit,
  // or a conversation that is gone: none says anything about the file.
  it.each<StoreError['reason']>([
    'failed',
    'out_of_order',
    'invalid',
    'cursor_out_of_range',
    'quota',
    'not_found',
  ])('is unreadable, so the report stays owed, for %s', (reason) => {
    expect(storedReportOfFailure(new StoreError({ reason, message: 'x' }))).toEqual({
      kind: 'unreadable',
    });
  });
});
