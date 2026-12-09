import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { attributeValue } from '@sheavly/core/text/text.utils';
import type { ControlRequest, SubAgentTarget } from './control.types.js';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { needsTextPrompt, notSubAgentPrompt, notTheStarterPrompt } from './control.prompt.js';

/**
 * The sub-agent the request's node is, with who started it as the registry records it. Throws a
 * `ToolCallError` (`invalid_input`) for any other node: a command, a service, an extension's node,
 * the calling agent's own node or one with no session. The title is one escaped line with quotes
 * made apostrophes, since whoever started the sub-agent wrote it and it sits inside quotes.
 */
export function subAgentOf(request: ControlRequest): SubAgentTarget {
  const { node } = request.node;
  const { sessionId } = node;

  if (node.kind !== 'agent' || node.parent === undefined || sessionId === undefined) {
    throw new ToolCallError({ reason: 'invalid_input', message: notSubAgentPrompt(node.id) });
  }

  const session = request.options.sessions.get(sessionId);

  return {
    sessionId,
    nodeId: node.id,
    title: attributeValue(session?.title ?? node.title),
    starter: session && 'parentId' in session ? session.parentId : undefined,
  };
}

/**
 * Refuses (`forbidden`) unless the caller owns `task`, the task of the node, as the one that
 * started it: it is the only one that may stop it. The task control checks it too (`task:cancel-any`
 * acts for the session it is given), but the rule is this tool's, so it holds over a task control
 * that does not, and the caller is told why, not that the task is unknown.
 */
export function requireOwner(params: { request: ControlRequest; task: TaskInfo }): void {
  const { request, task } = params;
  const { options, caller, node } = request;

  if (options.taskControl.getOwned({ id: task.id, sessionId: caller })) return;

  throw new ToolCallError({ reason: 'forbidden', message: notTheStarterPrompt(node.node.id) });
}

/** The request's text, which `message` and `interrupt` need. Throws `invalid_input` without it. */
export function requiredText(params: { request: ControlRequest; action: string }): string {
  const { text } = params.request;

  if (text !== undefined) return text;

  throw new ToolCallError({ reason: 'invalid_input', message: needsTextPrompt(params.action) });
}
