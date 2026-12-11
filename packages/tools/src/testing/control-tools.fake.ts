import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import type { ClosedNodeLookup } from '@sheavly/runtime/nodes/node-reader.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { startTaskTool } from '@sheavly/runtime/testing/start-task.fake';
import { createControlTool } from '../control/control.tool.js';
import { controlOf } from '../tasks/task-control.utils.js';
import { createTaskTools } from '../tasks/tasks.tool.js';

/**
 * `control` over one run's `sessions` and `tasks`, acting on tasks through `taskControl` (the
 * registry's own by default). The registry must have been built on `sessions.nodeOwners`.
 */
export function controlToolOf(
  sessions: SessionRegistry,
  tasks: TaskRegistry,
  taskControl: TaskControl = controlOf(tasks),
  closed?: ClosedNodeLookup,
) {
  return createControlTool({
    nodes: new NodeReader({ nodes: sessions.nodes, sessions, tasks, ...(closed && { closed }) }),
    sessions,
    children: { send: (params) => sessions.send(params), close: (id) => sessions.closeAgent(id) },
    taskControl,
  });
}

/** `start_task` (timed tasks, no workspace or process), the task tools and `control`. */
export function controlTools(sessions: SessionRegistry, tasks: TaskRegistry) {
  return [startTaskTool(tasks), ...createTaskTools(tasks), controlToolOf(sessions, tasks)];
}
