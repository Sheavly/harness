import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { missingNodeMessage } from '../nodes/nodes.prompt.js';
import { runControlAction } from './control-run.helper.js';
import { CONTROL_ACTIONS } from './control.constants.js';
import { controlPrompts } from './control.prompt.js';
import type { ControlOptions } from './control.types.js';

/**
 * `control`: acts on a node by its id. `cancel` stops running work, `message` sends a sub-agent a
 * message (it is the prompt of its next run when it is idle), `interrupt` stops a running
 * sub-agent and gives it a correction, and `close` lets an idle one go. The node is found for the
 * calling session alone, so another branch's node, a released one and one that never was read the
 * same; who may do what to a node is each action's own rule.
 */
export function createControlTool(options: ControlOptions) {
  return defineTool({
    name: 'control',
    description: controlPrompts.description,
    inputSchema: z.object({
      id: nodeIdSchema.describe(controlPrompts.id),
      action: z.enum(CONTROL_ACTIONS).describe(controlPrompts.action),
      text: z.string().min(1).optional().describe(controlPrompts.text),
    }),
    execute: async ({ input: { id, action, text }, context }) => {
      const caller = requireTaskSession({ context, tool: 'control' });
      const node = options.nodes.get({ sessionId: caller, id });

      if (!node) {
        throw new ToolCallError({ reason: 'not_found', message: missingNodeMessage(id) });
      }

      const call = { callId: context.callId, description: context.description };

      return await runControlAction({ action, request: { options, node, caller, text, call } });
    },
  });
}
