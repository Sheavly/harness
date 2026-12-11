import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import type { ClosedNodeLookup } from '@sheavly/runtime/nodes/node-reader.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { NodeWorkControl } from '@sheavly/runtime/nodes/node-work-control.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { startTaskTool } from '@sheavly/runtime/testing/start-task.fake';
import { createControlTool } from '../control/control.tool.js';
import { createAwaitTasksTool } from '../tasks/await-tasks.tool.js';

/**
 * `control` over one run's `sessions` and `tasks`, acting on nodes through a real `NodeWorkControl`
 * over the registry. The registry must have been built on `sessions.nodeOwners`.
 */
export function controlToolOf(
  sessions: SessionRegistry,
  tasks: TaskRegistry,
  closed?: ClosedNodeLookup,
) {
  return createControlTool({
    nodes: new NodeReader({ nodes: sessions.nodes, sessions, tasks, ...(closed && { closed }) }),
    sessions,
    children: { send: (params) => sessions.send(params), close: (id) => sessions.closeAgent(id) },
    nodeControl: new NodeWorkControl({ tasks }),
  });
}

/** `start_task` (timed tasks, no workspace or process), `await_tasks` and `control`. */
export function controlTools(sessions: SessionRegistry, tasks: TaskRegistry) {
  return [
    startTaskTool(tasks),
    createAwaitTasksTool({ nodeControl: new NodeWorkControl({ tasks }) }),
    controlToolOf(sessions, tasks),
  ];
}
