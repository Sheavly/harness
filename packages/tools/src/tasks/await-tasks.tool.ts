import { z } from 'zod';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { NodeControl } from '@sheavly/runtime/nodes/node-control.types';
import { awaitTasksPrompts, groupedTasksPrompt } from './await-tasks.prompt.js';

/**
 * Registers a completion group immediately; the registry holds notices until all members settle.
 * Members are named by node id, as `start_agent`, `run_command` and `nodes` show it; the node
 * control refuses the whole group, changing nothing, for one that is not the caller's to group.
 */
export function createAwaitTasksTool(params: { nodeControl: NodeControl }) {
  const { nodeControl } = params;

  return defineTool({
    name: 'await_tasks',
    description: awaitTasksPrompts.description,
    inputSchema: z.object({
      ids: z.array(nodeIdSchema).min(1).describe(awaitTasksPrompts.ids),
      reason: z.string().trim().min(1).describe(awaitTasksPrompts.reason),
    }),
    execute: async ({ input: { ids, reason }, context }) => {
      const sessionId = requireTaskSession({ context, tool: 'await_tasks' });

      nodeControl.group({ sessionId, ids, reason });

      return groupedTasksPrompt({ ids, reason });
    },
  });
}
