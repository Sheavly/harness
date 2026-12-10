import type { Tool } from '@sheavly/core/tool/tool.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { MAX_SESSION_DEPTH } from '@sheavly/runtime/sessions/sessions.constants';
import { createControlTool } from '../control/control.tool.js';
import { createTaskTools } from '../tasks/tasks.tool.js';
import { createReportStatusTool } from './report-status.tool.js';
import type { SubAgentOptions } from './sub-agent.types.js';

/**
 * The tools a sub-agent at `child`'s depth gets: the parent's, `report_status`, and what its depth
 * allows. `own` is what this sub-agent was given (a snapshot); `nested` builds the `start_agent`
 * it can call, which takes its own snapshot at that call (`startAgent`, `createSubAgentTool`,
 * passed in so this file does not import the tool that imports it).
 */
export function toolsFor(params: {
  own: SubAgentOptions;
  nested: SubAgentOptions;
  child: SessionRef;
  startAgent: (options: SubAgentOptions) => Tool;
}): Tool[] {
  const { own, nested, child, startAgent } = params;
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
    ...(canNest ? [startAgent(nested)] : []),
  ];
}
