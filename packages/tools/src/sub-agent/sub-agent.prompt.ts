import { escapedLine } from '@sheavly/core/text/text.utils';

/** The child role follows injected shared guidance and precedes child-specific extras. */
export const SUB_AGENT_INSTRUCTIONS = `# Sub-agent role
Work only on the assigned task. Use report_status before starting and when changing steps. Incorporate parent messages without losing valid requirements. Return a concise handoff with findings or changes, checks and blockers.`;

export const subAgentPrompts = {
  title: 'A short name, e.g. "Update ESLint rules"',
  task: 'Everything the sub-agent needs: it does not see your conversation',
  attachments:
    'Files of this conversation to hand the sub-agent, by reference (the attachment=<id> beside a file you were shown): it sees them in its first message. A file you do not name here is not visible to it.',
};

export function subAgentDescription(maxSessionDepth: number): string {
  return (
    'Start a sub-agent on a self-contained task. It runs in the background; its complete ' +
    'report comes to you automatically when it finishes. No need to poll: when you have nothing else ' +
    'to do, end your turn and you will be woken with the reply; await_tasks is not needed for it. Steer it with message_agent, ' +
    `stop it with cancel_task. Sub-agents nest at most ${maxSessionDepth} levels deep.`
  );
}

/** Why `start_agent` refused an `attachments` list: the run keeps none. */
export const NO_ATTACHMENTS_REFUSAL =
  'This conversation keeps no attachments, so there is nothing to hand the sub-agent: start it without `attachments` and put what it needs in the task.';

/** The reference the model gave, as one escaped line cut short: it is the model's own text, echoed. */
function shownReference(reference: string): string {
  const line = escapedLine(reference);

  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

/** Why `start_agent` refused a reference: it is not one of this conversation's files. */
export function unknownAttachmentRefusal(reference: string): string {
  return `${shownReference(reference)} is not a file of this conversation: use the attachment=<id> printed beside a file you were shown, or start the sub-agent without it.`;
}

/** Why `start_agent` could not read a file it was asked to hand over. */
export function unreadableAttachmentRefusal(reference: string): string {
  return `The file ${shownReference(reference)} could not be read right now: try again, or start the sub-agent without it.`;
}

export function startedSubAgentPrompt(params: {
  title: string;
  taskId: string;
  sessionId: string;
  depth: number;
}): string {
  const { title, taskId, sessionId, depth } = params;

  return (
    `Started sub-agent "${title}" as background task ${taskId} ` +
    `(session ${sessionId}, depth ${depth}). Its complete report comes to you automatically: ` +
    "don't poll task_status for it, and don't call await_tasks for it alone; once you have nothing else to do, end your turn and you will be woken. " +
    'Use message_agent with its session id to steer it, cancel_task to stop it.'
  );
}
