import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ModelId } from '@sheavly/protocol/model/model.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionInfoSchema } from '@sheavly/protocol/session/session.validator';
import { taskInfoSchema } from '@sheavly/protocol/task/task.validator';
import { loopBody } from '@sheavly/runtime/testing/loop-events.fake';
import {
  doneBody,
  OldStream,
  taskRunningBody,
} from '@sheavly/runtime/testing/pre-channel-stream.fake';

/** The call of the main agent that started the sub-agent, and the task that call made. */
const START_CALL = 'a1';
const AGENT_TASK = 'task_agent';

/**
 * Test-only: the combined stream the releases before the channel layout wrote for the run of
 * `useSubAgentRuns`: the main agent says three words and starts a sub-agent (its first run), the
 * sub-agent reports and finishes, which wakes a second run; a command the main agent started ends,
 * which wakes a third, and the conversation closes. The sessions, the model, the first prompt's
 * message id and the command are the real run's, so the stream joins its history and output.
 *
 * Nothing writes this stream any more, so it is built entry by entry, each checked against the
 * stream's schema; `at` counts from `firstAt` (the time of the first prompt) in steps of ten.
 */
export function oldRunStream(params: {
  main: SessionId;
  child: SessionId;
  modelId: ModelId;
  firstMessage: MessageId;
  firstAt: number;
  command: { taskId: string; outputRef: string; outputBytes: number };
}) {
  const { main, child, firstMessage: first } = params;
  const mainInfo = (more: Record<string, unknown> = {}) =>
    sessionInfoSchema.parse({
      id: main,
      rootId: main,
      depth: 1,
      title: 'Main',
      state: 'running',
      startedAt: params.firstAt,
      modelId: params.modelId,
      effort: 'medium',
      ...more,
    });
  const childInfo = (more: Record<string, unknown> = {}) =>
    sessionInfoSchema.parse({
      id: child,
      parentId: main,
      startedByCall: START_CALL,
      rootId: main,
      depth: 2,
      title: 'Reader',
      state: 'running',
      startedAt: params.firstAt + 30,
      ...more,
    });
  const command = (more: Record<string, unknown> = {}) =>
    taskInfoSchema.parse({
      id: params.command.taskId,
      callId: 'call_1',
      command: 'make',
      description: 'build',
      kind: 'task',
      status: 'running',
      startedAt: params.firstAt + 90,
      output: '',
      ...more,
    });
  const agentTask = taskInfoSchema.parse({
    id: AGENT_TASK,
    callId: START_CALL,
    command: 'Reader',
    description: 'Start a reader',
    kind: 'agent',
    agentSessionId: child,
    status: 'running',
    startedAt: params.firstAt + 30,
    output: '',
  });
  const finishedCommand = command({
    status: 'completed',
    exitCode: 0,
    endedAt: params.firstAt + 100,
    output: 'built',
    outputLog: {
      ref: params.command.outputRef,
      bytes: params.command.outputBytes,
      status: 'complete',
    },
  });
  const idle = { state: 'idle', lastOutcome: 'completed' };
  const ended = { state: 'completed', lastOutcome: 'completed', endedAt: params.firstAt + 9_000 };
  const stream = new OldStream();
  const say = (text: string) =>
    stream.appendEvent({ session: main, body: loopBody.text(text), messageId: first });
  const turn = () => {
    stream
      .appendEvent({ session: main, body: loopBody.usage(), messageId: first })
      .appendEvent({ session: main, body: loopBody.turnEnd(), messageId: first });
  };

  stream.appendUpdate({ type: 'session_started', session: mainInfo() });
  say('Reading ');
  say('the ');
  say('notes. ');
  stream
    .appendEvent({ session: main, body: loopBody.toolStarted(START_CALL), messageId: first })
    .appendEvent({ session: main, body: loopBody.usage(), messageId: first })
    .appendUpdate({ type: 'session_started', session: childInfo() })
    .appendEvent({ session: main, body: loopBody.turnEnd(), messageId: first })
    .appendEvent({
      session: main,
      body: taskRunningBody({ call: START_CALL, task: agentTask, nodeId: 'old-child' }),
      messageId: first,
    })
    .appendEvent({ session: main, body: doneBody(mainInfo()), messageId: first })
    .appendUpdate({ type: 'session_idle', session: mainInfo(idle) })
    .appendEvent({ session: child, body: loopBody.text('Child finished.'), messageId: first })
    .appendEvent({ session: child, body: doneBody(childInfo()), messageId: first })
    .appendUpdate({ type: 'session_ended', session: childInfo(ended) })
    .appendUpdate({ type: 'session_resumed', session: mainInfo() })
    .appendEvent({
      session: main,
      body: { type: 'task_completed', task: { ...agentTask, status: 'completed' } },
      messageId: first,
    });
  say('Main turn 2.');
  turn();
  stream
    .appendEvent({ session: main, body: doneBody(mainInfo()), messageId: first })
    .appendTask({ type: 'task_started', session: main, task: command() })
    .appendUpdate({ type: 'session_idle', session: mainInfo(idle) })
    .appendTask({ type: 'task_ended', session: main, task: finishedCommand })
    .appendEvent({
      session: main,
      body: { type: 'task_completed', task: finishedCommand },
      messageId: first,
    });
  say('Main turn 3.');
  turn();
  stream
    .appendEvent({ session: main, body: doneBody(mainInfo()), messageId: first })
    .appendUpdate({ type: 'session_ended', session: mainInfo(ended) });

  return stream.entries.map((entry, index) => ({ ...entry, at: params.firstAt + 10 * index }));
}
