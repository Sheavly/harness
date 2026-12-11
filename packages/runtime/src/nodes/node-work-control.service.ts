import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId, TaskInfo } from '@sheavly/protocol/task/task.types';
import { TaskError } from '../errors/tasks.errors.js';
import { TASK_INTERRUPT_REASON } from '../tasks/tasks.constants.js';
import type { TaskRegistry } from '../tasks/tasks.service.js';
import type { NodeControl } from './node-control.types.js';

/** The registry members a `NodeWorkControl` uses: no `start`, `cancelAll`, `cancelSession` or deliveries. */
type TaskSource = Pick<TaskRegistry, 'getOwned' | 'taskIdOf' | 'cancel' | 'group' | 'release'>;

/**
 * `NodeControl` over the run's task registry: the node is resolved to its work
 * (`TaskRegistry.taskIdOf`) and the session is the scope of every call, so work another session
 * owns, a node that is released and a node with no work all read as unknown. Work with no owner (a
 * task started with no session) is open to every session, exactly as `TaskRegistry.getOwned` is;
 * no production path starts an ownerless task. It owns nothing and checks no grant: the host wraps
 * it in a scope that does.
 */
export class NodeWorkControl implements NodeControl {
  readonly #tasks: TaskSource;

  constructor(params: { tasks: TaskSource }) {
    this.#tasks = params.tasks;
  }

  // The resolution, the ownership check and the stop happen in one call with nothing awaited
  // between them, so the answer cannot be stale when the work is stopped.
  cancel: NodeControl['cancel'] = async ({ sessionId, id }) => {
    const owned = this.#ownedWork({ sessionId, id });

    return owned && (await this.#tasks.cancel(owned.id));
  };

  // As `cancel`, with the abort reason that tells work it is stopped to be corrected, not to end.
  // The stopped work is silent, so no delivery would ever release it; it is released here so the
  // node and the report it held are free for the run that takes the correction.
  interrupt: NodeControl['interrupt'] = async ({ sessionId, id }) => {
    const owned = this.#ownedWork({ sessionId, id });

    if (!owned) return undefined;

    const stopped = await this.#tasks.cancel(owned.id, TASK_INTERRUPT_REASON);

    this.#tasks.release(owned.id);

    return stopped;
  };

  group: NodeControl['group'] = ({ sessionId, ids, reason }) => {
    const owned = ids.map((id) => this.#ownedWork({ sessionId, id }));
    const missing = ids.find((_, index) => owned[index] === undefined);

    if (missing !== undefined) {
      throw new TaskError({
        reason: 'unknown_task',
        message: `No work to group at node ${missing}: it does not exist, belongs to another agent, has no work or was released`,
      });
    }

    const tasks = owned.flatMap((task) => (task ? [task.id] : []));

    try {
      this.#tasks.group({ ids: tasks, reason, sessionId });
    } catch (caughtError) {
      throw caughtError instanceof TaskError
        ? withNodeIds({ error: caughtError, tasks, nodes: ids })
        : caughtError;
    }
  };

  /** The work of node `id` when `sessionId` started it; nothing for any other node. */
  #ownedWork(params: { sessionId: SessionId; id: NodeId }): TaskInfo | undefined {
    const { sessionId, id } = params;
    const taskId = this.#tasks.taskIdOf(id);

    return taskId === undefined ? undefined : this.#tasks.getOwned({ id: taskId, sessionId });
  }
}

/**
 * The registry's refusal of a group, worded by node: the task it names (`t3`) is the node the
 * caller gave (`c3`), and no task id reaches the model.
 */
function withNodeIds(params: { error: TaskError; tasks: TaskId[]; nodes: NodeId[] }): TaskError {
  const { error, tasks, nodes } = params;
  const index = error.taskId === undefined ? -1 : tasks.indexOf(error.taskId);
  const node = nodes[index];
  const task = error.taskId;

  if (node === undefined || task === undefined) return error;

  const message = error.message
    .replace(new RegExp(`\\b([Tt])ask ${task}\\b`, 'g'), (_, letter: string) =>
      letter === 'T' ? `Node ${node}` : `node ${node}`,
    )
    .replace(new RegExp(`\\b${task}\\b`, 'g'), node);

  return new TaskError({ reason: error.reason, message });
}
