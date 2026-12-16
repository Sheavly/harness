import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import type { RunOutcome, SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema, sessionInfoSchema } from '@sheavly/protocol/session/session.validator';
import { legacyStreamEntrySchema } from '../format-steps/stream-to-channels/stream-form-entry.validator.js';
import type { LegacyStreamEntry } from '../format-steps/stream-to-channels/stream-form.types.js';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { taskInfoSchema } from '@sheavly/protocol/task/task.validator';

/**
 * Test-only: the entries of a stream written before the channel layout, built the way the writers
 * built them (each checked against the stream's schema, so a test never holds one the writers could
 * not have written): a session's snapshots, loop events, tasks and queue notices, with the one
 * `seq` the whole stream counts and a time that rises by ten for each entry.
 */

/** The main session, a sub-agent of it and a sub-agent of that. */
export const mainId = () => sessionIdSchema.parse('session-main');
export const childId = () => sessionIdSchema.parse('session-child');
export const grandchildId = () => sessionIdSchema.parse('session-grandchild');

/** The ids of the first and the second prompt of a conversation. */
export const firstMessage = () => messageIdSchema.parse('11111111-1111-4111-8111-111111111111');
export const secondMessage = () => messageIdSchema.parse('22222222-2222-4222-8222-222222222222');

/** The model every session of a story runs on. */
export const storyModel = () => modelIdSchema.parse('33333333-3333-4333-8333-333333333333');

/** What a snapshot of a session that ended `as` says: its state, how its last run ended, and when. */
export const endedAs = (outcome: RunOutcome) => ({
  state: outcome,
  lastOutcome: outcome,
  endedAt: 9_000,
});

/** What a snapshot of the main session between two prompts says. */
export const idleAfter = (outcome: RunOutcome) => ({ state: 'idle', lastOutcome: outcome });

/** The main session, running unless `more` says otherwise. */
export const mainInfo = (more: Record<string, unknown> = {}): SessionInfo =>
  sessionInfoSchema.parse({
    id: mainId(),
    rootId: mainId(),
    depth: 1,
    title: 'Main',
    state: 'running',
    startedAt: 1_000,
    modelId: storyModel(),
    effort: 'medium',
    ...more,
  });

/** A sub-agent of the main session, started by call `call_1`, unless `more` says otherwise. */
export const childInfo = (more: Record<string, unknown> = {}): SessionInfo =>
  sessionInfoSchema.parse({
    id: childId(),
    parentId: mainId(),
    startedByCall: 'call_1',
    rootId: mainId(),
    depth: 2,
    title: 'Child',
    state: 'running',
    startedAt: 1_030,
    ...more,
  });

/** A sub-agent of the sub-agent, started by call `call_9`. */
export const grandchildInfo = (more: Record<string, unknown> = {}): SessionInfo =>
  sessionInfoSchema.parse({
    id: grandchildId(),
    parentId: childId(),
    startedByCall: 'call_9',
    rootId: mainId(),
    depth: 3,
    title: 'Grandchild',
    state: 'running',
    startedAt: 1_050,
    ...more,
  });

/** A command, running unless `more` says otherwise; with `outputLog` of `bytes` once it ended. */
export const taskInfo = (more: Record<string, unknown> = {}): TaskInfo =>
  taskInfoSchema.parse({
    id: 'task_1',
    callId: 'call_2',
    command: 'make',
    description: 'build',
    kind: 'task',
    status: 'running',
    startedAt: 1_090,
    output: '',
    ...more,
  });

/** What a command that ended with exit code 0 and `bytes` of output says. */
export const finishedTask = (bytes: number) => ({
  status: 'completed',
  exitCode: 0,
  endedAt: 1_100,
  output: 'built',
  outputLog: { ref: '44444444-4444-4444-8444-444444444444', bytes, status: 'complete' },
});

/** The `done` event of `session`'s run. */
export const doneBody = (session: SessionInfo) => ({
  type: 'done',
  reason: 'completed',
  session:
    'parentId' in session
      ? {
          id: session.id,
          parentId: session.parentId,
          startedByCall: session.startedByCall,
          rootId: session.rootId,
          depth: session.depth,
        }
      : { id: session.id, rootId: session.rootId, depth: 1 },
});

/** The `task_running` event of call `call` that launched `task`, naming the node `nodeId` when given. */
export const taskRunningBody = (params: { call: string; task: TaskInfo; nodeId?: string }) => ({
  type: 'task_running',
  call: { id: params.call, name: 'start_agent', input: {} },
  description: 'starting',
  task: params.task,
  message: { role: 'tool', toolCallId: params.call, content: 'started', isError: false },
  durationMs: 1,
  ...(params.nodeId !== undefined && { nodeId: params.nodeId }),
});

/** A history record of a user's message, with the id and the time it was written when given. */
export const userRecord = (params: {
  seq: number;
  content: string;
  id?: MessageId | undefined;
  at?: number;
  parts?: object[];
}): HistoryRecord => {
  const { seq, id, at, parts, content } = params;

  return historyRecordSchema.parse({
    seq,
    entry: {
      role: 'user',
      content,
      ...(id !== undefined && { id }),
      ...(at !== undefined && { at }),
      ...(parts !== undefined && { parts }),
    },
  });
};

/** A history record of the model's reply. */
export const assistantRecord = (params: { seq: number; content: string }): HistoryRecord =>
  historyRecordSchema.parse({
    seq: params.seq,
    entry: { role: 'assistant', content: params.content, toolCalls: [] },
  });

/** A combined stream as it is written: each entry added takes the next `seq` and a later time. */
export class OldStream {
  readonly entries: LegacyStreamEntry[] = [];
  readonly #eventSeqs = new Map<SessionId, number>();

  /** Adds an update about `session`'s snapshot: `session_started`, `session_idle`, `session_ended`, … */
  appendUpdate(params: {
    type: string;
    session: SessionInfo;
    messageId?: MessageId | undefined;
  }): this {
    const { type, session } = params;

    return this.#append({
      ...params,
      sessionId: session.id,
      body: { kind: 'update', update: { type, session } },
    });
  }

  /** Adds the end of a session and then its release, both with the snapshot `session`. */
  appendEndAndRelease(session: SessionInfo): this {
    return this.appendUpdate({ type: 'session_ended', session }).appendUpdate({
      type: 'session_released',
      session,
    });
  }

  /** Adds a loop event of `session`, numbered by the session's own event count. */
  appendEvent(params: {
    session: SessionId;
    body: object;
    messageId?: MessageId | undefined;
  }): this {
    const seq = this.#eventSeqs.get(params.session) ?? 0;

    this.#eventSeqs.set(params.session, seq + 1);

    return this.#append({
      ...params,
      sessionId: params.session,
      body: { kind: 'event', event: { seq, ...params.body } },
    });
  }

  /** Adds the start or the end of a task, under the session that started it. */
  appendTask(params: {
    type: 'task_started' | 'task_ended';
    session: SessionId;
    task: TaskInfo;
  }): this {
    const { type, task } = params;

    return this.#append({
      ...params,
      sessionId: params.session,
      body: { kind: 'task', update: { type, task } },
    });
  }

  /** Adds a notice of the queue, under the main session. */
  appendQueue(params: { update: object; messageId?: MessageId | undefined }): this {
    return this.#append({
      ...params,
      sessionId: mainId(),
      body: { kind: 'queue', update: params.update },
    });
  }

  #append(params: { sessionId: SessionId; messageId?: MessageId | undefined; body: object }): this {
    const { sessionId, messageId, body } = params;

    this.entries.push(
      legacyStreamEntrySchema.parse({
        seq: this.entries.length,
        sessionId,
        at: 1_000 + this.entries.length * 10,
        ...(messageId !== undefined && { messageId }),
        ...body,
      }),
    );

    return this;
  }
}

/** The main session and a sub-agent that ended and was released: a stream a test goes on from. */
export const releasedChildStream = () =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendUpdate({ type: 'session_started', session: childInfo() })
    .appendEndAndRelease(childInfo(endedAs('completed')));
