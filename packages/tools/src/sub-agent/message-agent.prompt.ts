export const messageAgentPrompts = {
  description:
    'Send a message to a sub-agent you started. While it works, it sees the message at its next ' +
    'step: new instructions, a narrower focus, an answer it needs. If it is idle (its report was ' +
    'delivered and it stayed open), the message is the prompt of its next run: it goes on from ' +
    'everything it already read and did, so use it for a follow-up on the same part of the work ' +
    'instead of starting a new sub-agent. Address it by the session id start_agent returned.',
  session: "The sub-agent's session id, from start_agent",
  message: 'What to tell it',
};

/** The answer to a message to a sub-agent that is working: it is queued for its next step. */
export function sentToRunningPrompt(params: { title: string; sessionId: string }): string {
  return `Sent to sub-agent "${params.title}" (session ${params.sessionId}). It sees the message at its next step.`;
}

/**
 * The answer to a message to an idle sub-agent that someone above its starter sent: it waits in the
 * inbox, and only the agent that started the sub-agent can start its next run.
 */
export function sentToIdlePrompt(params: { title: string; sessionId: string }): string {
  return `Sent to idle sub-agent "${params.title}" (session ${params.sessionId}). It sees the message when it next runs; the agent that started it starts that run.`;
}

/** The answer to a message that started the next run of an idle sub-agent. */
export function continuedAgentPrompt(params: {
  title: string;
  sessionId: string;
  taskId: string;
}): string {
  const { title, sessionId, taskId } = params;

  return (
    `Continuing idle sub-agent "${title}" (session ${sessionId}) as background task ${taskId}: ` +
    'your message is the prompt of its next run, and it keeps what it already read. Its report ' +
    "comes to you automatically, as before: don't poll task_status for it; once you have nothing " +
    'else to do, end your turn and you will be woken.'
  );
}

/** Why a message cannot continue a sub-agent whose last report has not reached the sender yet. */
export function reportPendingPrompt(sessionId: string): string {
  return `Sub-agent session ${sessionId} has finished a run whose report has not reached you yet. Wait for it, then message the sub-agent again.`;
}

/** Why an idle sub-agent cannot be continued from this tool (nothing remembers how to run it). */
export function cannotContinuePrompt(sessionId: string): string {
  return `Sub-agent session ${sessionId} is idle and cannot be continued from here. Start a new sub-agent for more work.`;
}

/** Why a message to a released sub-agent is refused. */
export function releasedAgentPrompt(sessionId: string): string {
  return `Sub-agent session ${sessionId} was closed or released, so it cannot be messaged. Start a new sub-agent for more work`;
}
