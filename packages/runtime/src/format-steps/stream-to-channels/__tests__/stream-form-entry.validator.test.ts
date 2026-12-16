import { describe, expect, it } from 'vitest';
import { legacyStreamEntrySchema } from '../stream-form-entry.validator.js';

const MESSAGE_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SESSION = {
  id: 'child',
  parentId: 'main',
  startedByCall: 'start-call',
  rootId: 'main',
  depth: 2,
  title: 'Read the docs',
  state: 'running',
  startedAt: 1,
};
const MAIN = { id: 'main', rootId: 'main', depth: 1, title: 'Chat', state: 'idle', startedAt: 0 };
const REQUEST = {
  id: 'approval-1',
  callId: 'call-1',
  tool: 'run_command',
  command: 'rm -rf build',
  concerns: [{ argument: '-rf', reason: 'deletes recursively' }],
  options: ['approve', 'skip', 'skip_with_message'],
};

/** An `update` entry of the old stream holding `update`. */
const updateEntry = (update: object) => ({
  seq: 0,
  at: 1,
  sessionId: 'main',
  kind: 'update',
  update,
});

describe('legacyStreamEntrySchema', () => {
  it("accepts a session's event and a session update, each naming its session", () => {
    const entries = [
      {
        seq: 0,
        at: 1_700_000_000_000,
        sessionId: 'child',
        kind: 'update',
        update: { type: 'session_started', session: SESSION },
      },
      {
        seq: 1,
        at: 1_700_000_000_001,
        sessionId: 'child',
        kind: 'event',
        event: { seq: 0, type: 'text_delta', text: 'hi' },
      },
    ];

    for (const entry of entries) expect(legacyStreamEntrySchema.parse(entry)).toEqual(entry);
  });

  it('takes an extension event published with seq 0 at a later stream position', () => {
    // Published outside any run, like storage_failed: the event's own seq is 0, the entry's is not.
    const entry = {
      seq: 12,
      at: 5,
      sessionId: 'main',
      kind: 'event',
      event: {
        seq: 0,
        type: 'extension_event',
        extension: 'acme',
        kind: 'acme.thing',
        version: 1,
        data: { n: 1 },
        text: 'A thing happened',
      },
    };

    expect(legacyStreamEntrySchema.parse(entry)).toEqual(entry);
  });

  it('rejects an entry without its session, a negative seq or an unknown kind', () => {
    const event = { seq: 0, type: 'text_delta', text: 'hi' };
    const base = { seq: 0, at: 1, sessionId: 'main', kind: 'event', event };

    expect(legacyStreamEntrySchema.safeParse({ ...base, sessionId: undefined }).success).toBe(
      false,
    );
    expect(legacyStreamEntrySchema.safeParse({ ...base, seq: -1 }).success).toBe(false);
    expect(legacyStreamEntrySchema.safeParse({ ...base, kind: 'log' }).success).toBe(false);
  });

  it('rejects an entry with no time, or one that is not whole non-negative milliseconds', () => {
    const base = {
      seq: 0,
      sessionId: 'main',
      kind: 'event',
      event: { seq: 0, type: 'text_delta', text: 'hi' },
    };

    expect(legacyStreamEntrySchema.safeParse(base).success).toBe(false);

    for (const at of [-1, 1.5, '2026-11-04T12:00:00Z', null]) {
      expect(legacyStreamEntrySchema.safeParse({ ...base, at }).success).toBe(false);
    }

    expect(legacyStreamEntrySchema.safeParse({ ...base, at: 0 }).success).toBe(true);
  });

  it('takes a done without messages, so the stream never carries the history', () => {
    const session = { id: 'main', rootId: 'main', depth: 1 };
    const done = { seq: 3, type: 'done', reason: 'completed', session };
    const entry = { seq: 9, at: 5, sessionId: 'main', kind: 'event' };

    expect(legacyStreamEntrySchema.parse({ ...entry, event: done })).toEqual({
      ...entry,
      event: done,
    });
    // A run's own done (with messages) parses too, but the stream drops what the schema doesn't know.
    const parsed = legacyStreamEntrySchema.parse({
      ...entry,
      event: { ...done, messages: [{ role: 'user', content: 'hi' }] },
    });

    expect(parsed.kind === 'event' && 'messages' in parsed.event).toBe(false);
  });
});

describe('a session update of the old stream', () => {
  it('accepts every update kind', () => {
    const updates = [
      { type: 'session_started', session: SESSION },
      { type: 'session_status', session: { ...SESSION, status: 'editing core' } },
      {
        type: 'session_message',
        session: SESSION,
        message: { from: 'main', content: 'skip tests', sentAt: 2 },
      },
      { type: 'session_idle', session: { ...SESSION, state: 'idle', lastOutcome: 'completed' } },
      { type: 'session_resumed', session: { ...SESSION, lastOutcome: 'interrupted' } },
      {
        type: 'session_ended',
        session: { ...SESSION, state: 'failed', endedAt: 3, lastOutcome: 'failed' },
      },
      {
        type: 'session_released',
        session: { ...SESSION, state: 'completed', endedAt: 3, lastOutcome: 'completed' },
      },
    ];

    for (const update of updates) {
      expect(legacyStreamEntrySchema.parse(updateEntry(update))).toEqual(updateEntry(update));
    }
  });

  it('rejects a last outcome that is not how a run ends', () => {
    const idle = (lastOutcome: string) =>
      updateEntry({
        type: 'session_idle',
        session: { ...SESSION, state: 'idle', lastOutcome },
      });

    expect(legacyStreamEntrySchema.safeParse(idle('max_turns')).success).toBe(true);
    expect(legacyStreamEntrySchema.safeParse(idle('idle')).success).toBe(false);
    expect(legacyStreamEntrySchema.safeParse(idle('running')).success).toBe(false);
  });

  it('rejects an unknown state and a depth below 1', () => {
    const started = (session: object) => updateEntry({ type: 'session_started', session });

    expect(
      legacyStreamEntrySchema.safeParse(started({ ...SESSION, state: 'paused' })).success,
    ).toBe(false);
    expect(legacyStreamEntrySchema.safeParse(started({ ...SESSION, depth: 0 })).success).toBe(
      false,
    );
  });

  it('tells the main session from a sub-agent: only a sub-agent has a parent and the call that started it', () => {
    const started = (session: object) => updateEntry({ type: 'session_started', session });
    const accepted = (session: object) => legacyStreamEntrySchema.safeParse(started(session));
    const { startedByCall: _call, ...noCall } = SESSION;
    const { parentId: _parent, ...noParent } = SESSION;

    expect(accepted(MAIN).success).toBe(true);
    expect(accepted(SESSION).success).toBe(true);

    // A sub-agent floats free without its parent, or without the call that started it.
    expect(accepted(noCall).success).toBe(false);
    expect(accepted(noParent).success).toBe(false);
    // The main session is started by a prompt: no parent, no call, and always depth 1.
    expect(accepted({ ...MAIN, parentId: 'x' }).success).toBe(false);
    expect(accepted({ ...MAIN, depth: 2 }).success).toBe(false);
    expect(accepted({ ...SESSION, depth: 1 }).success).toBe(false);
  });
});

describe('an approval of the old stream', () => {
  it("takes an approval a session's tool asked for, and its answer", () => {
    const requested = {
      seq: 4,
      at: 6,
      sessionId: 'main',
      kind: 'approval',
      update: { type: 'approval_requested', request: REQUEST },
    };
    const resolved = {
      seq: 5,
      at: 7,
      sessionId: 'main',
      kind: 'approval',
      update: { type: 'approval_resolved', id: 'a1', response: { decision: 'skip' } },
    };
    const cancelled = {
      seq: 6,
      at: 8,
      sessionId: 'main',
      kind: 'approval',
      update: { type: 'approval_cancelled', id: 'a1' },
    };

    for (const entry of [requested, resolved, cancelled]) {
      expect(legacyStreamEntrySchema.parse(entry)).toEqual(entry);
    }

    expect(
      legacyStreamEntrySchema.safeParse({
        ...cancelled,
        update: { type: 'approval_expired', id: 'a' },
      }).success,
    ).toBe(false);
  });
});

describe('a background task of the old stream', () => {
  it('carries a task starting and ending, under the session that started it', () => {
    const task = {
      id: 't1',
      kind: 'service',
      command: 'npm run dev',
      description: 'Dev server',
      startedAt: 1,
    };
    const started = {
      seq: 6,
      at: 8,
      sessionId: 'main',
      kind: 'task',
      update: { type: 'task_started', task: { ...task, status: 'running', output: '' } },
    };
    const ended = {
      seq: 7,
      at: 9,
      sessionId: 'main',
      kind: 'task',
      update: {
        type: 'task_ended',
        task: { ...task, status: 'failed', endedAt: 2, exitCode: 1, output: 'boom' },
      },
    };

    for (const entry of [started, ended]) {
      expect(legacyStreamEntrySchema.parse(entry)).toEqual(entry);
    }

    expect(
      legacyStreamEntrySchema.safeParse({ ...started, update: { type: 'task_paused', task } })
        .success,
    ).toBe(false);
  });
});

describe('a queue change of the old stream', () => {
  const entry = { seq: 8, at: 10, sessionId: 'main', kind: 'queue' };

  it('carries the queue after each change: a line joining, starting, or refused', () => {
    const updates = [
      { type: 'queue_changed', queued: ['first', 'second'] },
      { type: 'queue_changed', queued: ['first'], dropped: [MESSAGE_ID] },
      { type: 'prompt_started', messageId: MESSAGE_ID, text: 'first', queued: ['second'] },
      {
        type: 'prompt_refused',
        messageId: MESSAGE_ID,
        text: 'second',
        error: 'No skill is called nope',
        queued: [],
      },
    ];

    for (const update of updates) {
      expect(legacyStreamEntrySchema.parse({ ...entry, update })).toEqual({ ...entry, update });
    }
  });

  it('rejects a started or refused line with no message id, and a dropped that is not ids', () => {
    const updates = [
      { type: 'prompt_started', text: 'first', queued: [] },
      { type: 'prompt_refused', text: 'second', error: 'no', queued: [] },
      { type: 'prompt_started', messageId: 'm1', text: 'first', queued: [] },
      { type: 'queue_changed', queued: [], dropped: ['first'] },
      { type: 'queue_changed', queued: [], dropped: MESSAGE_ID },
    ];

    for (const update of updates) {
      expect(legacyStreamEntrySchema.safeParse({ ...entry, update }).success).toBe(false);
    }
  });

  it('rejects an update without the queue it leaves, or with an empty line', () => {
    expect(
      legacyStreamEntrySchema.safeParse({
        ...entry,
        update: { type: 'prompt_started', messageId: MESSAGE_ID, text: 'hi' },
      }).success,
    ).toBe(false);
    expect(
      legacyStreamEntrySchema.safeParse({
        ...entry,
        update: { type: 'queue_changed', queued: [''] },
      }).success,
    ).toBe(false);
    // A prompt of skills alone writes as nothing, and every follower must still read its start.
    expect(
      legacyStreamEntrySchema.safeParse({
        ...entry,
        update: { type: 'prompt_started', messageId: MESSAGE_ID, text: '', queued: [] },
      }).success,
    ).toBe(true);
  });
});
