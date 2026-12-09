import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { cannotContinuePrompt, reportPendingPrompt } from './control.prompt.js';
import type { ControlRequest, SubAgentTarget } from './control.types.js';

/**
 * The way to start the sub-agent's next run: what `start_agent` remembered of it, when the caller
 * is the session that started it. Throws a `ToolCallError` when nothing remembers how to run it,
 * so a caller can learn that before it stops anything (`interrupt` does).
 */
export function requireResumable(params: { request: ControlRequest; agent: SubAgentTarget }) {
  const { request, agent } = params;
  const resumable = request.options.resumes?.get(agent.sessionId);

  if (resumable?.parent !== request.caller) {
    throw new ToolCallError({ reason: 'unavailable', message: cannotContinuePrompt(agent.nodeId) });
  }

  return resumable;
}

/**
 * Starts the next run of the idle sub-agent `agent` with `text` as its prompt, on the history its
 * earlier runs left, when the caller is the session that started it; returns the task of that run,
 * or nothing for any other caller, who goes on to queue the message in its inbox. Throws a
 * `ToolCallError` when the sub-agent cannot be continued: nothing remembers how to run it, or a
 * run of it has a report that has not reached the caller yet (a second run's task would take a
 * node the first still holds).
 */
export function continueIdleAgent(params: {
  request: ControlRequest;
  agent: SubAgentTarget;
  text: string;
}): TaskInfo | undefined {
  const { request, agent, text } = params;
  const { options, caller, call } = request;

  // Only the starter continues it; anyone else above it queues a message, whatever is remembered.
  if (agent.starter !== caller) return undefined;

  const resumable = requireResumable({ request, agent });
  const owed = options.taskControl
    .list(caller)
    .some((task) => task.agentSessionId === agent.sessionId);

  if (owed) {
    throw new ToolCallError({ reason: 'unavailable', message: reportPendingPrompt(agent.nodeId) });
  }

  return resumable.start({ message: text, sessionId: caller, ...call });
}
