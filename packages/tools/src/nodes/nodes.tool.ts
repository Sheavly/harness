import { z } from 'zod';
import { now } from '@sheavly/core/clock/clock.helper';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { NODE_STATES } from '@sheavly/protocol/status/status.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import {
  DEFAULT_NODE_DEPTH,
  MAX_LISTED_NODES,
  MAX_NODE_DEPTH,
  MS_PER_MINUTE,
} from './nodes.constants.js';
import { inspectPrompts, missingNodeMessage, nodesPrompts } from './nodes.prompt.js';
import { firstReportLine, formatNodeDetail, formatNodeList, nodeKindOf } from './nodes.utils.js';

/** Lists the nodes below the calling session as a tree, bounded, with a marker for what is left out. */
function createNodesTool(nodes: NodeInspection) {
  return defineTool({
    name: 'nodes',
    description: nodesPrompts.description,
    inputSchema: z.object({
      depth: z.number().int().min(1).max(MAX_NODE_DEPTH).optional().describe(nodesPrompts.depth),
      kind: z.string().min(1).max(80).optional().describe(nodesPrompts.kind),
      state: z.enum(NODE_STATES).optional().describe(nodesPrompts.state),
      active_within_minutes: z
        .number()
        .positive()
        .optional()
        .describe(nodesPrompts.activeWithinMinutes),
    }),
    execute: async ({ input, context }) => {
      const sessionId = requireTaskSession({ context, tool: 'nodes' });
      const kind = input.kind === undefined ? undefined : nodeKindOf(input.kind);

      if (input.kind !== undefined && kind === undefined) {
        throw new ToolCallError({
          reason: 'invalid_input',
          message:
            'kind is agent, command, service, or an extension kind written <extension>.<name>',
        });
      }

      const at = now();
      const found = nodes.list({
        sessionId,
        filter: {
          depth: input.depth ?? DEFAULT_NODE_DEPTH,
          kind,
          state: input.state,
          since:
            input.active_within_minutes === undefined
              ? undefined
              : at - input.active_within_minutes * MS_PER_MINUTE,
        },
      });
      const reports = new Map(
        found
          .slice(0, MAX_LISTED_NODES)
          .filter((each) => each.node.state === 'idle')
          .flatMap((each) => {
            const report = nodes.get({ sessionId, id: each.node.id })?.report;
            const line = report === undefined ? undefined : firstReportLine(report);

            return line === undefined ? [] : [[each.node.id, line] as const];
          }),
      );

      return formatNodeList({ found, shown: MAX_LISTED_NODES, now: at, reports });
    },
  });
}

/** Shows one node below the calling session: an id of another branch reads as one that never was. */
function createInspectTool(nodes: NodeInspection) {
  return defineTool({
    name: 'inspect',
    description: inspectPrompts.description,
    inputSchema: z.object({ id: nodeIdSchema.describe(inspectPrompts.id) }),
    execute: async ({ input: { id }, context }) => {
      const sessionId = requireTaskSession({ context, tool: 'inspect' });
      const detail = nodes.get({ sessionId, id });

      if (!detail) {
        throw new ToolCallError({ reason: 'not_found', message: missingNodeMessage(id) });
      }

      return formatNodeDetail({ detail, now: now() });
    },
  });
}

/**
 * The tools to see the nodes below the calling session and look into one: `nodes` lists them as
 * a bounded tree, `inspect` shows one. They act through a `NodeInspection` (the `node:read`
 * grant), always for the session of the call, and write nothing.
 */
export function createNodeTools(nodes: NodeInspection) {
  return [createNodesTool(nodes), createInspectTool(nodes)];
}
