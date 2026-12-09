import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { isOpenState } from '@sheavly/runtime/nodes/nodes.utils';
import { requireOwner, subAgentOf } from './control-agent.helper.js';
import {
  alreadyEndedPrompt,
  cancelledPrompt,
  closedPrompt,
  idleNothingRunningPrompt,
  noWorkPrompt,
  notClosablePrompt,
  notTheStarterPrompt,
} from './control.prompt.js';
import type { ControlRequest } from './control.types.js';

/**
 * Stops the running work of a node, whatever it is (a command, a service or a sub-agent), and
 * waits until it has exited. It is silent: the agent that asks knows. Only
 * the session that owns the task, the one that started it, can (`task:cancel-any` refuses any
 * other). An idle sub-agent has nothing running, a node that ended has nothing to cancel, and a
 * node with no work (the caller's own) is refused.
 */
export async function cancelNode(request: ControlRequest): Promise<string> {
  const { options, caller, node } = request;
  const { id, state } = node.node;

  if (node.task?.status !== 'running') {
    if (state === 'idle') return idleNothingRunningPrompt(id);

    return isOpenState(state) ? noWorkPrompt(id) : alreadyEndedPrompt({ id, state });
  }

  requireOwner({ request, task: node.task });

  const stopped = await options.taskControl.cancel({ id: node.task.id, sessionId: caller });

  if (!stopped) {
    throw new ToolCallError({ reason: 'forbidden', message: notTheStarterPrompt(id) });
  }

  return cancelledPrompt({ id, status: stopped.status });
}

/**
 * Lets an idle sub-agent the caller started go: ends it and its idle descendants and frees their
 * sessions (`ChildSessionScope.close`), so its log stays readable and nothing else does. A running
 * sub-agent is refused (cancel or interrupt it first), as is one whose last report has not reached
 * the caller, which closing would lose.
 */
export function closeNode(request: ControlRequest): string {
  const { options, caller, node } = request;
  const agent = subAgentOf(request);
  const { state } = node.node;

  if (agent.starter !== caller) {
    throw new ToolCallError({ reason: 'forbidden', message: notTheStarterPrompt(agent.nodeId) });
  }

  if (!isOpenState(state)) return alreadyEndedPrompt({ id: agent.nodeId, state });

  if (state !== 'idle' || !options.children.close(agent.sessionId)) {
    return notClosablePrompt(agent.nodeId);
  }

  // The close released its idle descendants as well, and each entry holds a history.
  options.resumes?.forgetReleased((id) => options.sessions.isReleased(id));

  return closedPrompt({ title: agent.title, id: agent.nodeId });
}
