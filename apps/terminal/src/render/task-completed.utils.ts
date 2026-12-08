import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { Look } from './render.types.js';
import { commandLine, firstLine, seconds, shownTaskId } from './render.utils.js';

type FinishedTask = Extract<EntryEvent, { type: 'task_completed' }>['task'];

/** What a finished task says; `at` is when it is drawn, for a task that has no end time. */
export function taskFacts(params: { task: FinishedTask; at: number }) {
  const { task, at } = params;

  return {
    ok: task.status === 'completed',
    id: shownTaskId(task.id),
    status: task.status,
    exit: task.exitCode === undefined ? '' : ` · exit ${task.exitCode ?? '?'}`,
    elapsed: seconds((task.endedAt ?? at) - task.startedAt),
    command: commandLine(task.command),
    output: firstLine(task.error ?? task.output.split('\n').filter(Boolean).at(-1) ?? ''),
  };
}

/** The line a finished task says; `at` is when it is drawn, for a task that has no end time. */
export function taskCompletedLine(params: { look: Look; task: FinishedTask; at: number }): string {
  return params.look.taskCompleted(taskFacts(params));
}
