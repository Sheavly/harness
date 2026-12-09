import { z } from 'zod';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import { formatTask, missingTaskMessage } from '@sheavly/runtime/tasks/tasks.utils';
import { now } from '@sheavly/core/clock/clock.helper';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { createAwaitTasksTool } from './await-tasks.tool.js';
import { controlOf } from './task-control.utils.js';
import type { TaskToolsSource } from './tasks.types.js';
import { taskStatusPrompts, taskStatusResponse } from './tasks.prompt.js';

/** The same answer for an unknown, a foreign and a released id: see `missingTaskMessage`. */
function missingTask(id: TaskId): ToolCallError {
  return new ToolCallError({ reason: 'not_found', message: missingTaskMessage(id) });
}

/** Lets the agent check on background tasks: one task (with output) or a list of all. */
function createTaskStatusTool(tasks: TaskControl) {
  return defineTool({
    name: 'task_status',
    description: taskStatusPrompts.description,
    inputSchema: z.object({
      id: taskIdSchema.optional().describe(taskStatusPrompts.id),
    }),
    execute: async ({ input: { id }, context }) => {
      // The registry is shared by the run's sessions: a session sees only its own tasks.
      const sessionId = requireTaskSession({ context, tool: 'task_status' });

      if (id) {
        const task = tasks.getOwned({ id, sessionId });

        if (!task) throw missingTask(id);

        return taskStatusResponse({
          content: formatTask({ task, now: now(), report: tasks.report(id, sessionId) }),
          running: task.status === 'running',
        });
      }

      const all = tasks.list(sessionId);

      if (all.length === 0) return 'No background tasks.';

      return taskStatusResponse({
        content: all.map((task) => formatTask({ task, now: now(), outputChars: 0 })).join('\n'),
        running: all.some((task) => task.status === 'running'),
      });
    },
  });
}

/**
 * The tools for inspecting and grouping the background tasks of the calling session, whatever
 * started them: they act through a `TaskControl` (the `task:read-any` grant), always for the
 * session of the call. An app that holds the run's whole `TaskRegistry` may pass it: it is read
 * through the same calls (`controlOf`), so the tools never ask the registry for more than a
 * `TaskControl` gives. Given `{ tasks, nodes }`, `await_tasks` also takes a node's id for its task.
 * Stopping work is `control`'s.
 */
export function createTaskTools(source: TaskToolsSource) {
  const { tasks, nodes } = 'tasks' in source ? source : { tasks: source, nodes: undefined };
  const control = controlOf(tasks);

  return [createTaskStatusTool(control), createAwaitTasksTool({ tasks: control, nodes })];
}
