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

/** The names a call may use, each as one escaped, cut line in quotes: they come from the user's config. */
function quotedNames(names: readonly string[]): string {
  return names.map((name) => `"${shownReference(name)}"`).join(', ');
}

/** The `model` input's guidance: the names it can take, as the app gave them (none: not offered). */
export function modelInputPrompt(names: readonly string[]): string {
  if (names.length === 0) return 'No other model is offered here: leave it out.';

  return `The model the sub-agent runs on, by name: one of ${quotedNames(names)}. Leave it out to run it on your own model.`;
}

/**
 * Why `start_agent` refused a `model`: the name is not one it can choose. With the models
 * `restricted` the advice to leave `model` out is dropped, since your own model may be refused too.
 */
export function unknownModelRefusal(params: {
  name: string;
  names: readonly string[];
  restricted: boolean;
}): string {
  const { name, names, restricted } = params;

  if (names.length === 0) {
    return 'No other model is offered here: start the sub-agent without `model`.';
  }

  const instead = restricted ? '.' : ', or start the sub-agent without `model`.';

  return `${shownReference(name)} is not a model you can choose: use one of ${quotedNames(names)}${instead}`;
}

/** Why `start_agent` refused every start: the models allowed for sub-agents here are none. */
export const NO_MODEL_ALLOWED_REFUSAL =
  'No model is allowed for sub-agents here, so none can be started: do the work yourself.';

/** Why `start_agent` refused a call with no `model`: your own model is not one a sub-agent may run on here. */
export function ownModelNotAllowedRefusal(names: readonly string[]): string {
  return `Your own model is not one a sub-agent may run on here, so a sub-agent cannot start on it: choose a model with \`model\`, one of ${quotedNames(names)}.`;
}

export function subAgentDescription(maxSessionDepth: number): string {
  return (
    'Start a sub-agent on a self-contained task. It runs in the background; its complete ' +
    'report comes to you automatically when it finishes. No need to poll: when you have nothing else ' +
    'to do, end your turn and you will be woken with the reply; await_tasks is not needed for it. Message, interrupt, ' +
    'cancel or close it with control, by the node id this returns. ' +
    `Sub-agents nest at most ${maxSessionDepth} levels deep.`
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

/** `nodeId` is the id `control` takes; with none the text says to find it with `nodes` instead. */
export function startedSubAgentPrompt(params: {
  title: string;
  taskId: string;
  nodeId: string | undefined;
  depth: number;
}): string {
  const { title, taskId, nodeId, depth } = params;
  const where = nodeId === undefined ? `depth ${depth}` : `node ${nodeId}, depth ${depth}`;
  const control =
    nodeId === undefined
      ? 'Find its node with nodes, then use control to message, interrupt, cancel or close it.'
      : 'Use control with its node id to message, interrupt, cancel or close it.';

  return (
    `Started sub-agent "${title}" as background task ${taskId} ` +
    `(${where}). Its complete report comes to you automatically: ` +
    "don't poll task_status for it, and don't call await_tasks for it alone; once you have nothing else to do, end your turn and you will be woken. " +
    control
  );
}
