import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { requiredText, subAgentOf } from './control-agent.helper.js';
import { continueIdleAgent, requireResumable } from './control-continue.helper.js';
import {
  alreadyEndedPrompt,
  continuedAgentPrompt,
  groupedInterruptPrompt,
  idleNothingRunningPrompt,
  interruptedEndedPrompt,
  interruptedPrompt,
  notTheStarterPrompt,
  sentToIdlePrompt,
  sentToRunningPrompt,
} from './control.prompt.js';
import type { ControlRequest } from './control.types.js';

/**
 * Sends the sub-agent a message. While it works it sees the message at its next step; when it is
 * idle and the caller started it, the message is the prompt of its next run, on its history; from
 * above its starter, a message to an idle one waits in its inbox. A closed or released one is
 * refused.
 */
export async function messageNode(request: ControlRequest): Promise<string> {
  const { options, caller } = request;
  const agent = subAgentOf(request);
  const text = requiredText({ request, action: 'message' });

  // A released sub-agent has no node to find, so it never gets here: `control` answers it as a
  // node that was never there.
  const idle = options.sessions.get(agent.sessionId)?.state === 'idle';
  const started = idle ? await continueIdleAgent({ request, agent, text }) : undefined;

  if (started) {
    return continuedAgentPrompt({ title: agent.title, id: agent.nodeId });
  }

  options.children.send({ id: agent.sessionId, content: text, from: caller });

  return idle
    ? sentToIdlePrompt({ title: agent.title, id: agent.nodeId })
    : sentToRunningPrompt({ title: agent.title, id: agent.nodeId });
}

/**
 * Stops the work a running sub-agent is doing and gives it `text` as the prompt of its next run,
 * keeping the history it has. Only the session that started it can: any other is refused here,
 * before anything else is checked, and the node control enforces the same ownership when it
 * stops the work. A sub-agent that is not running has nothing to stop, and one that ended
 * instead of staying open cannot take the correction.
 */
export async function interruptNode(request: ControlRequest): Promise<string> {
  const { options, caller, node } = request;
  const agent = subAgentOf(request);
  const text = requiredText({ request, action: 'interrupt' });
  const task = node.task;

  if (task?.status !== 'running') {
    return node.node.state === 'idle'
      ? idleNothingRunningPrompt(agent.nodeId)
      : alreadyEndedPrompt({ id: agent.nodeId, state: node.node.state });
  }

  // Only the starter may interrupt, and only the starter may learn of its group: a session above
  // it would otherwise see another session's await group. The check comes first, so nothing else
  // is answered to a non-starter and nothing is stopped.
  if (agent.starter !== caller) {
    throw new ToolCallError({ reason: 'forbidden', message: notTheStarterPrompt(agent.nodeId) });
  }

  // A task in an await_tasks group is held until the group is delivered, so it cannot be released
  // for the correction's run to take its node.
  if (task.reason !== undefined) {
    throw new ToolCallError({
      reason: 'unavailable',
      message: groupedInterruptPrompt(agent.nodeId),
    });
  }

  // Before anything is stopped: a stop cannot be undone, and without a way to run it again the
  // sub-agent could not take the correction.
  requireResumable({ request, agent });

  const stopped = await options.nodeControl.interrupt({ sessionId: caller, id: agent.nodeId });

  if (!stopped) {
    throw new ToolCallError({ reason: 'forbidden', message: notTheStarterPrompt(agent.nodeId) });
  }

  const after = options.sessions.get(agent.sessionId);
  const started =
    after?.state === 'idle' ? await continueIdleAgent({ request, agent, text }) : undefined;

  if (!started) {
    return interruptedEndedPrompt({ id: agent.nodeId, state: after?.state ?? 'released' });
  }

  return interruptedPrompt({ title: agent.title, id: agent.nodeId });
}
