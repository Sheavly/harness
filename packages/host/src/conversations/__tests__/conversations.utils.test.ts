import { describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { historyMessageSchema } from '@sheavly/protocol/history/history.validator';
import type { Message } from '@sheavly/protocol/message/message.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { INTERRUPTED_CALL } from '../conversations.constants.js';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { migrationFailure, repairHistory } from '../conversations.utils.js';

/** Whether a failure with each reason of a `StoreError` is kept, over every reason the store has. */
const CASES: { reason: StoreError['reason']; kept: boolean }[] = [
  { reason: 'invalid', kept: true },
  { reason: 'quota', kept: false },
  { reason: 'failed', kept: false },
  { reason: 'out_of_order', kept: false },
  { reason: 'cursor_out_of_range', kept: false },
  { reason: 'not_found', kept: false },
];

/** A `Record` over the reasons: a reason the store gains is a compile error here until it is listed. */
const EVERY_REASON: Record<StoreError['reason'], true> = {
  invalid: true,
  quota: true,
  failed: true,
  out_of_order: true,
  cursor_out_of_range: true,
  not_found: true,
};

describe('which migration failures are recorded', () => {
  it('has a case for every reason of a store error', () => {
    expect(CASES.map(({ reason }) => reason).sort()).toEqual(Object.keys(EVERY_REASON).sort());
  });

  it.each(CASES)('a store error of reason $reason is recorded: $kept', ({ reason, kept }) => {
    const error = new StoreError({ reason, message: 'x' });

    expect(migrationFailure(error).recorded).toBe(kept);
  });

  it('records an unexpected error and a value that is no error', () => {
    expect(migrationFailure(new TypeError('bug'))).toMatchObject({
      failure: 'unexpected',
      reason: 'TypeError',
      recorded: true,
    });
    expect(migrationFailure('text')).toMatchObject({ reason: 'unknown', recorded: true });
  });
});

const AT = 5_000;
const c1 = callIdSchema.parse('c1');
const c2 = callIdSchema.parse('c2');
const c3 = callIdSchema.parse('c3');

const user = (content: string): Message => ({ role: 'user', content, at: 1 });
const asking = (...ids: (typeof c1)[]): Message => ({
  role: 'assistant',
  content: '',
  toolCalls: ids.map((id) => ({ id, name: 'read_file', input: {} })),
  at: 2,
});
const result = (id: typeof c1, content = 'ok'): Message => ({
  role: 'tool',
  toolCallId: id,
  content,
  isError: false,
  at: 3,
});
const placeholder = (id: typeof c1): Message => ({
  role: 'tool',
  toolCallId: id,
  content: INTERRUPTED_CALL,
  isError: true,
  at: AT,
});

/** The roles and ids of a history, to read an order at a glance. */
const shape = (messages: readonly HistoryMessage[]) =>
  messages.map((m) => (m.role === 'tool' ? `tool:${m.toolCallId}` : m.role));

describe('repairHistory', () => {
  it('returns a history that is already valid as it is', () => {
    const history = [user('go'), asking(c1, c2), result(c1), result(c2), user('next')];

    expect(repairHistory({ messages: history, at: AT })).toEqual(history);
    expect(repairHistory({ messages: [], at: AT })).toEqual([]);
  });

  it('gives a call with no result a placeholder, saying it returned nothing', () => {
    const repaired = repairHistory({ messages: [user('go'), asking(c1)], at: AT });

    expect(repaired).toEqual([user('go'), asking(c1), placeholder(c1)]);
    expect(repaired.at(-1)).toMatchObject({ isError: true, content: INTERRUPTED_CALL });
  });

  it('adds only the missing ones, after the results that did arrive, in call order', () => {
    const history = [user('go'), asking(c1, c2, c3), result(c2)];

    expect(shape(repairHistory({ messages: history, at: AT }))).toEqual([
      'user',
      'assistant',
      'tool:c2', // the result that came back stays where it was
      'tool:c1',
      'tool:c3',
    ]);
  });

  it('keeps the messages after a call’s results in place', () => {
    const history = [user('a'), asking(c1, c2), result(c1), user('b')];

    expect(shape(repairHistory({ messages: history, at: AT }))).toEqual([
      'user',
      'assistant',
      'tool:c1',
      'tool:c2',
      'user',
    ]);
  });

  it('repairs each assistant message on its own', () => {
    const history = [user('a'), asking(c1), user('b'), asking(c2), result(c2), user('c')];

    expect(shape(repairHistory({ messages: history, at: AT }))).toEqual([
      'user',
      'assistant',
      'tool:c1',
      'user',
      'assistant',
      'tool:c2',
      'user',
    ]);
  });

  it('keeps a stored notice after a turn’s results, and does not orphan a result', () => {
    const notice = historyMessageSchema.parse({
      role: 'notice',
      notice: {
        kind: 'task-finished',
        context: { reason: 'Compare', startedAt: 10, durationMs: 10, userMessagesSinceStart: 1 },
        task: {
          id: 't1',
          kind: 'task',
          command: 'ls',
          description: 'list',
          status: 'completed',
          output: '',
          startedAt: 1,
        },
      },
      at: 4,
    });
    const history = [user('go'), asking(c1, c2), result(c1), result(c2), notice, user('next')];

    expect(repairHistory({ messages: history, at: AT })).toEqual(history);
    expect(shape(repairHistory({ messages: [user('go'), asking(c1), notice], at: AT }))).toEqual([
      'user',
      'assistant',
      'tool:c1',
      'notice',
    ]);
  });

  it('leaves its input alone', () => {
    const history = [user('go'), asking(c1)];

    repairHistory({ messages: history, at: AT });
    expect(history).toHaveLength(2);
  });
});
