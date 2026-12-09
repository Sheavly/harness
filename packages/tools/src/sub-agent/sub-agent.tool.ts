import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@sheavly/protocol/attachment/attachment.constants';
import { MAX_SESSION_DEPTH } from '@sheavly/runtime/sessions/sessions.constants';
import { attachmentsFor } from './sub-agent-attachments.helper.js';
import { MAX_REFERENCE_CHARS } from './sub-agent.constants.js';
import { launcherFor } from './sub-agent-launch.helper.js';
import { createTaskTools } from '../tasks/tasks.tool.js';
import { createReportStatusTool } from './report-status.tool.js';
import { createControlTool } from '../control/control.tool.js';
import { subAgentDescription, subAgentPrompts, startedSubAgentPrompt } from './sub-agent.prompt.js';
import type { SubAgentOptions } from './sub-agent.types.js';
import type { SessionRef } from '@sheavly/protocol/session/session.types';

/**
 * `options` with the provider the sub-agent was pinned to, still holding the live `tools` and
 * `hooks` of `options` (copied as descriptors, so a getter stays a getter): a `start_agent` the
 * sub-agent calls later reads what is shared at that call, not what was shared when it started.
 * Every descriptor is copied as configurable, so options the caller froze still work, as they did
 * when the options were spread.
 */
function pinProvider(params: {
  options: SubAgentOptions;
  selected: ReturnType<NonNullable<SubAgentOptions['selectProvider']>>;
}): SubAgentOptions {
  const { options, selected } = params;
  const original: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(options);
  const copied: PropertyDescriptorMap = {};

  for (const key of Reflect.ownKeys(original)) {
    copied[key] = { ...original[key], configurable: true };
  }

  const pinned = Object.defineProperties({}, copied);

  return Object.defineProperties(pinned, {
    provider: { value: selected.provider, enumerable: true, writable: true, configurable: true },
    selectProvider: {
      value: () => selected,
      enumerable: true,
      writable: true,
      configurable: true,
    },
  }) as SubAgentOptions;
}

/**
 * The tools a sub-agent at `child`'s depth gets: the parent's, `report_status`, and what its depth
 * allows. `own` is what this sub-agent was given (a snapshot); `nested` builds the `start_agent`
 * it can call, which takes its own snapshot at that call.
 */
function toolsFor(params: { own: SubAgentOptions; nested: SubAgentOptions; child: SessionRef }) {
  const { own, nested, child } = params;
  const { children, sessions, taskControl, nodes } = own.scopes;
  const canNest = child.depth < MAX_SESSION_DEPTH;
  const control = createControlTool({
    nodes,
    sessions,
    children,
    taskControl,
    ...(own.resumes && { resumes: own.resumes }),
  });

  return [
    ...own.tools,
    createReportStatusTool({ children }),
    // Background-capable tools need inspection, grouping and control even at the depth cap.
    ...(canNest || own.withTaskTools
      ? [...createTaskTools({ tasks: taskControl, nodes }), control]
      : []),
    ...(canNest ? [createSubAgentTool(nested)] : []),
  ];
}

/**
 * `start_agent`: starts a sub-agent, a nested agent loop on one task, as a background task of
 * the calling session. The sub-agent gets its own session (id, linked to the caller as parent),
 * its own `sessionStart`, the tools and hooks the parent chose, and `report_status`. Below the
 * depth cap it can start sub-agents of its own; at the cap (depth 3) it can't, and the session
 * registry refuses anyway. Its report, its final answer whole, comes back as the task's report.
 */
export function createSubAgentTool(options: SubAgentOptions) {
  const wiring = options.scopes;

  return defineTool({
    name: 'start_agent',
    description: subAgentDescription(MAX_SESSION_DEPTH),
    inputSchema: z.object({
      title: z.string().min(1).max(80).describe(subAgentPrompts.title),
      task: z.string().min(1).describe(subAgentPrompts.task),
      attachments: z
        .array(z.string().min(1).max(MAX_REFERENCE_CHARS))
        .max(MAX_ATTACHMENTS_PER_MESSAGE)
        .optional()
        .describe(subAgentPrompts.attachments),
    }),
    execute: async ({ input: { title, task, attachments: references = [] }, context, signal }) => {
      if (!context.session) {
        throw new ToolCallError({
          reason: 'unavailable',
          message: 'start_agent only works inside an agent session',
        });
      }

      // Before the child exists: a reference that is wrong refuses the call and starts nothing.
      const files = await attachmentsFor({ reader: options.attachments, references, signal });

      // Throws for an unknown or ended parent, and at the depth cap: no session floats free.
      const child = wiring.children.startChild({
        parentId: context.session.id,
        startedByCall: context.callId,
        title,
      });
      const selected = options.selectProvider?.() ?? { provider: options.provider };

      if (selected.selection) {
        wiring.children.setModel({ id: child.id, ...selected.selection });
      }

      // Spreading reads the `tools` and `hooks` getters once: what this sub-agent runs with is
      // what was shared now, even if something is revoked while it runs.
      const childOptions = {
        ...options,
        provider: selected.provider,
        selectProvider: () => selected,
      };
      const nestedOptions = pinProvider({ options, selected });
      // The tools are built when a run starts, from the snapshot taken at this call; a nested
      // `start_agent` takes its own snapshot when it is called.
      const launch = launcherFor({
        wiring,
        options: childOptions,
        child,
        title,
        tools: () => toolsFor({ own: childOptions, nested: nestedOptions, child }),
      });
      const started = launch({
        message: task,
        files,
        callId: context.callId,
        description: context.description,
        sessionId: context.session.id,
      });

      // Once the first run completes the sub-agent stays idle, and `control` continues it through
      // this; an entry of a session that was released is not kept.
      options.resumes?.forgetReleased((id) => wiring.sessions.isReleased(id));
      options.resumes?.remember({
        id: child.id,
        agent: { parent: context.session.id, start: launch },
      });

      // The id `control` takes: the node the sub-agent's session is, one level below the caller.
      const node = wiring.nodes
        .list({ sessionId: context.session.id, filter: { depth: 1 } })
        .find((each) => each.node.sessionId === child.id);

      return startedSubAgentPrompt({
        title,
        taskId: started.id,
        nodeId: node?.node.id,
        depth: child.depth,
      });
    },
  });
}
