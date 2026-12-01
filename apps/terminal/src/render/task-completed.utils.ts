import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { Look } from './render.types.js';
import { commandLine, firstLine, seconds, shownTaskId } from './render.utils.js';

/** The line a finished task says; `at` is when it is drawn, for a task that has no end time. */
export function taskCompletedLine(params: {
  look: Look;
  task: Extract<EntryEvent, { type: 'task_completed' }>['task'];
  at: number;
}): string {
  const { look, task, at } = params;

  return look.taskCompleted({
    ok: task.status === 'completed',
    id: shownTaskId(task.id),
    status: task.status,
    exit: task.exitCode === undefined ? '' : ` · exit ${task.exitCode ?? '?'}`,
    elapsed: seconds((task.endedAt ?? at) - task.startedAt),
    command: commandLine(task.command),
    output: firstLine(task.error ?? task.output.split('\n').filter(Boolean).at(-1) ?? ''),
  });
}
