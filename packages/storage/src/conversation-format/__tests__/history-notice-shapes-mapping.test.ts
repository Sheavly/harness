import { describe, expect, it } from 'vitest';
import {
  changedText,
  isRecord,
  readLine,
} from '@sheavly/runtime/format-steps/history-notice-shapes/history-notice-shapes-line.utils';
import { readLegacyHistoryRecord } from '../../conversation-store/old-notice-shape.utils.js';

const CONTEXT = { reason: 'why', startedAt: 1, durationMs: 2, userMessagesSinceStart: 0 };
const OLD_TASK = { id: 't1', command: 'make', description: 'd', status: 'completed', output: 'o' };
const NEW_TASK = { ...OLD_TASK, kind: 'task' };

/** A history record for `notice`, as a line: `seq` first, as the writer writes it. */
const recordOf = (notice: unknown): Record<string, unknown> => ({
  seq: 7,
  entry: { role: 'notice', notice, at: 3 },
});

type Shape = { name: string; old: unknown; expected: unknown };

/**
 * Every old shape the history reader's mapping handles, with what it becomes written by hand from
 * what the mapping is for (a snapshot with no `kind` is a command, `task`, with `kind` last), not by
 * the code: the old line, and the line the step must write.
 */
const SHAPES: Shape[] = [
  {
    name: 'a task-finished notice whose task has no kind',
    old: recordOf({ kind: 'task-finished', task: OLD_TASK, context: CONTEXT }),
    expected: recordOf({ kind: 'task-finished', task: NEW_TASK, context: CONTEXT }),
  },
  {
    name: 'a tasks-finished notice whose notices hold tasks with no kind',
    old: recordOf({
      kind: 'tasks-finished',
      reason: 'r',
      notices: [
        { kind: 'task-finished', task: OLD_TASK, context: CONTEXT },
        { kind: 'task-finished', task: { ...OLD_TASK, id: 't2' }, context: CONTEXT },
      ],
      context: CONTEXT,
    }),
    expected: recordOf({
      kind: 'tasks-finished',
      reason: 'r',
      notices: [
        { kind: 'task-finished', task: NEW_TASK, context: CONTEXT },
        { kind: 'task-finished', task: { ...NEW_TASK, id: 't2' }, context: CONTEXT },
      ],
      context: CONTEXT,
    }),
  },
  {
    name: 'a tasks-finished notice with one task that has a kind and one that has none',
    old: recordOf({
      kind: 'tasks-finished',
      notices: [
        { kind: 'task-finished', task: { ...OLD_TASK, kind: 'agent' }, context: CONTEXT },
        { kind: 'task-finished', task: OLD_TASK, context: CONTEXT },
      ],
    }),
    expected: recordOf({
      kind: 'tasks-finished',
      notices: [
        { kind: 'task-finished', task: { ...OLD_TASK, kind: 'agent' }, context: CONTEXT },
        { kind: 'task-finished', task: NEW_TASK, context: CONTEXT },
      ],
    }),
  },
  {
    name: 'a notice of another kind that carries a task with no kind (read the same way, the schema judges it)',
    old: recordOf({ kind: 'hook-failed', task: OLD_TASK }),
    expected: recordOf({ kind: 'hook-failed', task: NEW_TASK }),
  },
  {
    name: 'a notice of another kind that carries notices with a task with no kind',
    old: recordOf({ kind: 'hook-failed', notices: [{ task: OLD_TASK }, 'text'] }),
    expected: recordOf({ kind: 'hook-failed', notices: [{ task: NEW_TASK }, 'text'] }),
  },
  {
    name: 'notices inside notices',
    old: recordOf({ kind: 'x', notices: [{ kind: 'y', notices: [{ task: OLD_TASK }] }] }),
    expected: recordOf({ kind: 'x', notices: [{ kind: 'y', notices: [{ task: NEW_TASK }] }] }),
  },
  {
    name: 'a task with every optional key, which keeps its place and gets the kind last',
    old: recordOf({ task: { ...OLD_TASK, error: 'e', exitCode: 1, endedAt: 9 } }),
    expected: recordOf({
      task: { ...OLD_TASK, error: 'e', exitCode: 1, endedAt: 9, kind: 'task' },
    }),
  },
];

/** Lines that are not old, which the step leaves as the bytes they have. */
const UNCHANGED: Shape[] = [
  {
    name: 'a task that has a kind, even one the schema does not know',
    old: recordOf({ kind: 'task-finished', task: { ...OLD_TASK, kind: 'bogus' } }),
    expected: undefined,
  },
  {
    name: 'a task that is not an object',
    old: recordOf({ kind: 'task-finished', task: 'text' }),
    expected: undefined,
  },
  {
    name: 'a notice with no task and no notices',
    old: recordOf({ kind: 'hook-failed', hook: 'h' }),
    expected: undefined,
  },
  {
    name: 'a notice entry with no notice',
    old: { seq: 1, entry: { role: 'notice' } },
    expected: undefined,
  },
  {
    name: 'a user message that names a task',
    old: { seq: 1, entry: { role: 'user', content: 'a "notice" with "task": {}' } },
    expected: undefined,
  },
  {
    name: 'a notice key on a record that is not a notice entry',
    old: { seq: 1, entry: { role: 'user', notice: { task: OLD_TASK } } },
    expected: undefined,
  },
];

describe.each(SHAPES)('the old shape: $name', ({ old, expected }) => {
  const line = JSON.stringify(old);

  it('is written as the line written by hand', () => {
    expect(changedText(line)).toBe(JSON.stringify(expected));
  });

  it('is what the history reader reads the old line as: the old path is the reference', () => {
    expect(JSON.parse(changedText(line) ?? '')).toEqual(readLegacyHistoryRecord(old));
  });

  it('is current when written, so a second pass changes nothing', () => {
    expect(changedText(changedText(line) ?? '')).toBeUndefined();
  });

  it('keeps seq and the order of the keys of the record', () => {
    const written: unknown = JSON.parse(changedText(line) ?? '');

    expect(isRecord(written) ? Object.keys(written) : []).toEqual(['seq', 'entry']);
    expect(isRecord(written) ? written.seq : undefined).toBe(7);
  });
});

describe.each(UNCHANGED)('a line that stays: $name', ({ old }) => {
  it('is not written, as the reader reads it as it is', () => {
    expect(changedText(JSON.stringify(old))).toBeUndefined();
    expect(readLine(JSON.stringify(old))).toEqual({ state: 'current' });
    expect(readLegacyHistoryRecord(old)).toEqual(old);
  });
});

describe('a line that could be a notice and is not a record', () => {
  it.each(['{"seq":1,"entry":{"role":"notice"', '[1,"notice"]', '"notice"'])(
    'is damaged: %s',
    (text) => {
      expect(readLine(text)).toEqual({ state: 'damaged' });
      expect(changedText(text)).toBeUndefined();
    },
  );

  it('is not looked at when it does not name a notice', () => {
    expect(readLine('{"seq":1,"entry":{"role":"user"')).toEqual({ state: 'current' });
  });
});
