import type { NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';

/**
 * What the task tools act on: a `TaskControl`, which asks for a session on every call, or the
 * run's whole `TaskRegistry` for an app that holds it, read through the same calls (`controlOf`).
 */
export type TaskControlSource = TaskControl | TaskRegistry;

/**
 * What `createTaskTools` is given: a source, or a source with the nodes below the calling session
 * (`NodeInspection`), which lets `await_tasks` take a node's id for its task.
 */
export type TaskToolsSource =
  TaskControlSource | { tasks: TaskControlSource; nodes: NodeInspection };
