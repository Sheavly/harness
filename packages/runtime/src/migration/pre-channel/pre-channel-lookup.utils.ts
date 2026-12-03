import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { WORK_IS_SUB_AGENT } from '../../tasks/tasks.constants.js';
import type { TaskNodeLookup } from './pre-channel-agent.types.js';
import type { PreChannelPlan } from './pre-channel.types.js';

/** The key a command or a service is known by: task ids come again after a reopen, start times do not repeat. */
const workKey = (task: TaskInfo): string => `${task.id}@${String(task.startedAt)}`;

/**
 * The node a launched task is, for the `task_running` events of the agent that launched it: the
 * agent node of the session a sub-agent's task runs, or the command's or service's node of the task
 * as it started. None for a task the stream never showed.
 */
export function taskNodeLookupOf(plan: PreChannelPlan): TaskNodeLookup {
  const agents = new Map<string, NodeId>();
  const works = new Map<string, NodeId>();

  for (const node of plan.nodes) {
    if (node.shape === 'agent') agents.set(node.session, node.id);
    else works.set(workKey(node.first), node.id);
  }

  return (task) => {
    if (!WORK_IS_SUB_AGENT[task.kind]) return works.get(workKey(task));

    return task.agentSessionId === undefined ? undefined : agents.get(task.agentSessionId);
  };
}
