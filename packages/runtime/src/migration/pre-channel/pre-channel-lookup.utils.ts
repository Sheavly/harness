import type { CallId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { WORK_IS_SUB_AGENT } from '../../tasks/tasks.constants.js';
import type { TaskNodeLookup } from './pre-channel-agent.types.js';
import type { AgentPlan, PreChannelPlan } from './pre-channel.types.js';

/** The key a command or a service is known by: task ids come again after a reopen, start times do not repeat. */
const workKey = (task: TaskInfo): string => `${task.id}@${String(task.startedAt)}`;

/** The key of the sub-agents a call of a node started: a call id is a provider's, so it only means something per parent. */
export const spawnKey = (params: { parent: NodeId; call: CallId }): string =>
  `${params.parent}\u0000${params.call}`;

/**
 * The one agent node of `candidates` the task started: the only one, or the one that began
 * closest to the task, and none when two began equally close, since which one it was would be a guess.
 */
function nearestStart(params: {
  candidates: readonly AgentPlan[] | undefined;
  task: TaskInfo;
}): NodeId | undefined {
  const { candidates, task } = params;
  const ranked = (candidates ?? [])
    .map((node) => ({ id: node.id, gap: Math.abs(node.opened.startedAt - task.startedAt) }))
    .sort((a, b) => a.gap - b.gap);

  return ranked.length === 1 || (ranked[0] && ranked[0].gap !== ranked[1]?.gap)
    ? ranked[0]?.id
    : undefined;
}

/**
 * The node a launched task is, for the `task_running` events of the agent that launched it: the
 * agent node of the session a sub-agent's task runs, or the command's or service's node of the task
 * as it started. None for a task the stream never showed.
 *
 * A sub-agent's task of the earlier releases names no session (`agentSessionId` came later), so it
 * is found the way the session names it: the agent node the launching agent's call started, by the
 * call id the task carries (`startedByCall`).
 */
export function taskNodeLookupOf(plan: PreChannelPlan): TaskNodeLookup {
  const agents = new Map<string, NodeId>();
  const spawned = new Map<string, AgentPlan[]>();
  const works = new Map<string, NodeId>();

  for (const node of plan.nodes) {
    if (node.shape === 'work') {
      works.set(workKey(node.first), node.id);
      continue;
    }

    agents.set(node.session, node.id);

    const { parent } = node;
    const call = node.opened.spawnedBy;

    if (parent === undefined || call === undefined) continue;

    const key = spawnKey({ parent, call });

    spawned.set(key, [...(spawned.get(key) ?? []), node]);
  }

  const startedBy = (params: { task: TaskInfo; launcher: NodeId }): NodeId | undefined =>
    params.task.callId === undefined
      ? undefined
      : nearestStart({
          candidates: spawned.get(spawnKey({ parent: params.launcher, call: params.task.callId })),
          task: params.task,
        });

  return ({ task, launcher }) => {
    // An old-form task (read as kind `task`) the planner made no command node for is the child
    // its call started.
    if (!WORK_IS_SUB_AGENT[task.kind]) {
      return works.get(workKey(task)) ?? startedBy({ task, launcher });
    }

    const named = task.agentSessionId === undefined ? undefined : agents.get(task.agentSessionId);

    return named ?? startedBy({ task, launcher });
  };
}
