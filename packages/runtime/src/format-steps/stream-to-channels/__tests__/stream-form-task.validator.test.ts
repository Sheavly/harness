import { describe, expect, it } from 'vitest';
import { storedStreamEntrySchema } from '../stream-form-stored.validator.js';

const SESSION = '7c3e1a90-2b4d-4e6f-8a1c-3d5e7f9b0a12';
const AGENT = '2f8a6b14-9c3d-4e51-a7b0-6d1e4c8f2a95';
const CALL = 'call_1';

/** A task snapshot as the first versions wrote it: every key a current one has, but `kind`. */
const OLD_TASK = {
  id: 'task-1',
  callId: CALL,
  command: 'echo done',
  description: 'Say done',
  status: 'completed',
  startedAt: 10,
  endedAt: 20,
  exitCode: 0,
  output: 'done',
};
const CURRENT_TASK = { ...OLD_TASK, kind: 'task' };
const CONTEXT = { reason: 'waiting', startedAt: 10, durationMs: 10, userMessagesSinceStart: 0 };

const entry = (parts: Record<string, unknown>) => ({
  seq: 1,
  sessionId: SESSION,
  at: 2,
  ...parts,
});
const event = (body: Record<string, unknown>) =>
  entry({ kind: 'event', event: { seq: 1, ...body } });

describe('a task snapshot written before it had a kind', () => {
  it.each(['task_started', 'task_ended'])('reads the snapshot of %s as a task', (type) => {
    expect(
      storedStreamEntrySchema.parse(entry({ kind: 'task', update: { type, task: OLD_TASK } })),
    ).toEqual(entry({ kind: 'task', update: { type, task: CURRENT_TASK } }));
  });

  it('reads the snapshot of a task_running event', () => {
    const running = {
      type: 'task_running',
      call: { id: CALL, name: 'run_command', input: {} },
      description: 'Say done',
      message: { role: 'tool', toolCallId: CALL, content: 'started', isError: false },
      durationMs: 3,
    };

    expect(storedStreamEntrySchema.parse(event({ ...running, task: OLD_TASK }))).toEqual(
      event({ ...running, task: CURRENT_TASK }),
    );
  });

  it('reads the snapshot of a task_completed event', () => {
    expect(
      storedStreamEntrySchema.parse(event({ type: 'task_completed', task: OLD_TASK })),
    ).toEqual(event({ type: 'task_completed', task: CURRENT_TASK }));
  });

  it('reads the snapshot inside a task-finished notice', () => {
    const notice = { kind: 'task-finished', context: CONTEXT };

    expect(
      storedStreamEntrySchema.parse(
        event({ type: 'harness_notice', notice: { ...notice, task: OLD_TASK } }),
      ),
    ).toEqual(event({ type: 'harness_notice', notice: { ...notice, task: CURRENT_TASK } }));
  });

  it('reads the snapshots inside a tasks-finished notice, beside a report that has none', () => {
    const report = {
      kind: 'agent-report',
      agent: {
        id: AGENT,
        parentId: SESSION,
        rootId: SESSION,
        startedByCall: CALL,
        depth: 2,
        title: 'Helper',
        state: 'completed',
        lastOutcome: 'completed',
        startedAt: 5,
        endedAt: 9,
      },
      taskId: 'task-2',
      outcome: 'completed',
      report: 'All good',
      context: CONTEXT,
    };
    const notice = (task: unknown) => ({
      kind: 'tasks-finished',
      reason: 'waiting',
      context: CONTEXT,
      notices: [{ kind: 'task-finished', context: CONTEXT, task }, report],
    });

    expect(
      storedStreamEntrySchema.parse(event({ type: 'harness_notice', notice: notice(OLD_TASK) })),
    ).toEqual(event({ type: 'harness_notice', notice: notice(CURRENT_TASK) }));
  });

  it('keeps the kind a snapshot has, and still refuses one that is not a kind', () => {
    const service = { ...OLD_TASK, kind: 'service' };

    expect(storedStreamEntrySchema.parse(event({ type: 'task_completed', task: service }))).toEqual(
      event({ type: 'task_completed', task: service }),
    );
    expect(
      storedStreamEntrySchema.safeParse(
        event({ type: 'task_completed', task: { ...OLD_TASK, kind: 'job' } }),
      ).success,
    ).toBe(false);
  });
});

describe('a summary failure written before it had a failure kind', () => {
  const failed = {
    type: 'summary_failed',
    reason: 'threshold',
    error: 'The summarizer failed',
    retriesLeft: 2,
  };

  it('reads it as a generation failure', () => {
    expect(storedStreamEntrySchema.parse(event(failed))).toEqual(
      event({ ...failed, kind: 'generation' }),
    );
  });

  it('keeps the kind one has', () => {
    const sized = { ...failed, kind: 'size' };

    expect(storedStreamEntrySchema.parse(event(sized))).toEqual(event(sized));
  });
});

describe('an entry that matches no known old shape', () => {
  it('is still refused, so the reader is no more permissive than before', () => {
    const unknown = [
      event({ type: 'task_completed', task: { id: 'task-1' } }),
      event({ type: 'task_completed' }),
      event({ type: 'summary_failed', reason: 'threshold', error: 'x' }),
      event({ type: 'harness_notice', notice: { kind: 'task-finished', context: CONTEXT } }),
      event({ type: 'harness_notice', notice: { kind: 'unknown-notice' } }),
      entry({ kind: 'task', update: { type: 'task_started' } }),
      entry({ kind: 'task', update: { type: 'task_started', task: 'not a snapshot' } }),
    ];

    for (const candidate of unknown) {
      expect(storedStreamEntrySchema.safeParse(candidate).success).toBe(false);
    }
  });

  it('is not read from a stream line of another kind that carries a task', () => {
    expect(
      storedStreamEntrySchema.safeParse(entry({ kind: 'queue', update: { task: OLD_TASK } }))
        .success,
    ).toBe(false);
  });
});
