export const controlPrompts = {
  description:
    'Act on a node you started, by its id (from start_agent, nodes or inspect). ' +
    'cancel stops running work: a command, a service or a sub-agent. ' +
    'message sends a sub-agent a message: while it works it sees the message at its next step; ' +
    'when it is idle (its report was delivered and it stayed open) the message is the prompt of ' +
    'its next run, on everything it already read, so use it for a follow-up on the same part of ' +
    'the work instead of starting a new sub-agent. ' +
    'interrupt stops what a running sub-agent is doing and gives it your correction as the prompt ' +
    'of its next run, keeping what it already read. ' +
    'close lets an idle sub-agent go when you no longer need it; its log stays readable. ' +
    'Only the agent that started a node can cancel, interrupt or close it. A sub-agent is ' +
    'messaged by the agent that started it or one above it. Each answer says what happened.',
  id: 'The node id, e.g. c3, from start_agent, nodes or inspect',
  action: 'What to do to the node',
  text: 'The message for message, or the correction for interrupt',
};

/** What a node that is no sub-agent is told when an action only a sub-agent takes is asked of it. */
export function notSubAgentPrompt(id: string): string {
  return `Node ${id} is not a sub-agent: only a sub-agent can be messaged, interrupted or closed.`;
}

/** What an action that needs text says when the call has none. */
export function needsTextPrompt(action: string): string {
  return `${action} needs text: ${action === 'message' ? 'the message to send' : 'the correction to give'}.`;
}

/** Why an action only the agent that started a node may take is refused for any other. */
export function notTheStarterPrompt(id: string): string {
  return `Only the agent that started node ${id} can do that to it.`;
}

/** The answer for a node that has already ended, which nothing can be done to. */
export function alreadyEndedPrompt(params: { id: string; state: string }): string {
  return `Node ${params.id} has already ended (${params.state}): nothing can be done to it.`;
}

/** The answer for an idle sub-agent asked to cancel or interrupt: nothing of it is running. */
export function idleNothingRunningPrompt(id: string): string {
  return `Node ${id} is idle: nothing is running. Message it to give it more work, or close it to let it go.`;
}

/** The answer for a node that is open but has no work to cancel (your own node, or none started). */
export function noWorkPrompt(id: string): string {
  return `Node ${id} has no running work to cancel.`;
}

/** The answer for a cancel: it waits until the work has exited. */
export function cancelledPrompt(params: { id: string; status: string }): string {
  return `Cancelled node ${params.id}: it has ended (${params.status}).`;
}

/** The answer for a close. */
export function closedPrompt(params: { title: string; id: string }): string {
  return `Closed sub-agent "${params.title}" (node ${params.id}). Its log stays readable; start a new sub-agent for more work.`;
}

/** Why a sub-agent cannot be closed now. */
export function notClosablePrompt(id: string): string {
  return `Node ${id} cannot be closed yet: it is running, or a run of it has a report that has not reached you. Cancel it, or wait for its report, then close it.`;
}

/** The answer for a message to a sub-agent that is working: it is queued for its next step. */
export function sentToRunningPrompt(params: { title: string; id: string }): string {
  return `Sent to sub-agent "${params.title}" (node ${params.id}). It sees the message at its next step.`;
}

/**
 * The answer for a message to an idle sub-agent from someone above its starter: it waits in the
 * inbox, and only the agent that started the sub-agent can start its next run.
 */
export function sentToIdlePrompt(params: { title: string; id: string }): string {
  return `Sent to idle sub-agent "${params.title}" (node ${params.id}). It sees the message when it next runs; the agent that started it starts that run.`;
}

/** The answer for a message that started the next run of an idle sub-agent. */
export function continuedAgentPrompt(params: {
  title: string;
  id: string;
  taskId: string;
}): string {
  const { title, id, taskId } = params;

  return (
    `Continuing idle sub-agent "${title}" (node ${id}) as background task ${taskId}: ` +
    'your message is the prompt of its next run, and it keeps what it already read. Its report ' +
    "comes to you automatically, as before: don't poll task_status for it; once you have nothing " +
    'else to do, end your turn and you will be woken.'
  );
}

/** The answer for an interrupt: the run stopped and the correction started the next one. */
export function interruptedPrompt(params: { title: string; id: string; taskId: string }): string {
  const { title, id, taskId } = params;

  return (
    `Interrupted sub-agent "${title}" (node ${id}) and gave it your correction as the prompt of ` +
    `its next run, background task ${taskId}. It keeps what it already read. Its report comes to ` +
    "you automatically: don't poll task_status for it; once you have nothing else to do, end " +
    'your turn and you will be woken.'
  );
}

/** Why a sub-agent whose result is held for an await_tasks group cannot be interrupted. */
export function groupedInterruptPrompt(id: string): string {
  return `Node ${id} is part of an await_tasks group, whose results are held until every member finishes, so it cannot be interrupted. Cancel it, or wait for the group.`;
}

/** The answer for an interrupt after which the sub-agent was no longer there to take the correction. */
export function interruptedEndedPrompt(params: { id: string; state: string }): string {
  return `Stopped node ${params.id}, but it ended (${params.state}) and could not take the correction. Start a new sub-agent for more work.`;
}

/** Why a message cannot continue a sub-agent whose last report has not reached the sender yet. */
export function reportPendingPrompt(id: string): string {
  return `Sub-agent node ${id} has finished a run whose report has not reached you yet. Wait for it, then message the sub-agent again.`;
}

/**
 * Why a message did not start a run: the sub-agent started another, or stopped being idle, while
 * the message was being prepared. Nothing was started for the message.
 */
export function startedMeanwhilePrompt(id: string): string {
  return `Sub-agent node ${id} started another run while this message was being prepared, so it was not sent and no task was started for it. Wait for that run's report, then message the sub-agent again.`;
}

/** Why a sub-agent cannot be continued or corrected from this tool (nothing remembers how to run it). */
export function cannotContinuePrompt(id: string): string {
  return `Sub-agent node ${id} cannot be continued from here: nothing remembers how to run it again. Start a new sub-agent for more work.`;
}
