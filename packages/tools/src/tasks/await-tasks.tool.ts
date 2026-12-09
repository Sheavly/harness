import { z } from 'zod';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import type { NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import { awaitTasksPrompts, groupedTasksPrompt } from './await-tasks.prompt.js';

/**
 * The task `id` names: the id of a task the session owns, or else the node below the session whose
 * task the session owns. An id that is neither stays as it was, a task id the group refuses as it
 * refuses any unknown one, so a node of another branch, and one whose task another session owns (a
 * grandchild's), read as one that never was, and the answer never names that task.
 */
function taskOf(params: {
  id: TaskId;
  sessionId: SessionId;
  tasks: TaskControl;
  nodes: NodeInspection | undefined;
}): TaskId {
  const { id, sessionId, tasks, nodes } = params;

  if (tasks.getOwned({ id, sessionId })) return id;

  const nodeId = nodeIdSchema.safeParse(id);
  const found = nodeId.success ? nodes?.get({ sessionId, id: nodeId.data })?.task?.id : undefined;

  return found !== undefined && tasks.getOwned({ id: found, sessionId }) ? found : id;
}

/**
 * Registers a completion group immediately; the registry holds notices until all members settle.
 * With `nodes` a member may be named by its node id, as `start_agent` and `nodes` show it.
 */
export function createAwaitTasksTool(params: {
  tasks: TaskControl;
  nodes?: NodeInspection | undefined;
}) {
  const { tasks, nodes } = params;

  return defineTool({
    name: 'await_tasks',
    description: awaitTasksPrompts.description,
    inputSchema: z.object({
      ids: z.array(taskIdSchema).min(1).describe(awaitTasksPrompts.ids),
      reason: z.string().trim().min(1).describe(awaitTasksPrompts.reason),
    }),
    execute: async ({ input: { ids, reason }, context }) => {
      const sessionId = requireTaskSession({ context, tool: 'await_tasks' });
      const members = ids.map((id) => taskOf({ id, sessionId, tasks, nodes }));

      tasks.group({ ids: members, reason, sessionId });

      return groupedTasksPrompt({ ids: members, reason });
    },
  });
}
