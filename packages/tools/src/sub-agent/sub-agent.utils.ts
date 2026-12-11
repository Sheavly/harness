import { escapedLine } from '@sheavly/core/text/text.utils';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { MAX_MODEL_NAME_CHARS, NO_REPLY } from './sub-agent.constants.js';
import type { SubAgentModels } from './sub-agent.types.js';

/**
 * What a sub-agent reported: its final answer, whole. That is the unbroken run of assistant
 * messages that ends its last reply, joined in order with nothing between them, because after an
 * output-limit cut the continuation resumes mid-text. Anything before a tool call, a tool result
 * or another entry is work in progress, not the report. An empty one is skipped, and a history
 * with no reply gives a placeholder, so a parent never gets a blank result.
 */
export function finalReply(messages: readonly HistoryMessage[]): string {
  // A message that made tool calls is work in progress, never the report: a run that ended right
  // after a tool result has no reply, and the walk back below stops before such a message too.
  const last = messages.findLastIndex(
    (message) => isTextOnlyReply(message) && message.content.trim(),
  );

  if (last === -1) return NO_REPLY;

  let first = last;

  while (isTextOnlyReply(messages[first - 1])) first -= 1;

  return messages
    .slice(first, last + 1)
    .filter(isTextOnlyReply)
    .map((message) => message.content)
    .join('');
}

function isTextOnlyReply(
  message: HistoryMessage | undefined,
): message is Extract<HistoryMessage, { role: 'assistant' }> {
  return message?.role === 'assistant' && message.toolCalls.length === 0;
}

/**
 * `name` as `start_agent` can be asked for it: trimmed, or nothing when it is blank, longer than
 * `MAX_MODEL_NAME_CHARS` or would not read back the same once printed as one escaped line (a line
 * break, a control character, a tag). An app offers only names that pass, so every name listed to
 * the model is one it can send back.
 */
export function offerableModelName(name: string): string | undefined {
  const trimmed = name.trim();

  if (trimmed === '' || trimmed.length > MAX_MODEL_NAME_CHARS) return undefined;

  return escapedLine(trimmed) === trimmed ? trimmed : undefined;
}

/** What two model names are compared by: ignoring case and outer whitespace, as `start_agent` matches a name. */
export function modelNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * `models` narrowed to the names in `allowed`, matched by `modelNameKey`: what `start_agent` lists
 * and accepts, what a call with no `model` is judged by (the parent's own model must be allowed)
 * and what a restored sub-agent may be run on. A name in `allowed` that no model has is ignored.
 * An empty `allowed` narrows nothing. With a list and no `models` nothing can be allowed, so every
 * start is refused rather than let through unrestricted.
 */
export function restrictModels(params: {
  models: SubAgentModels | undefined;
  allowed: readonly string[];
}): SubAgentModels | undefined {
  const { models, allowed } = params;

  if (allowed.length === 0) return models;

  const keys = new Set(allowed.map(modelNameKey));
  const permits = (name: string) => keys.has(modelNameKey(name));

  if (models === undefined) {
    return { names: [], select: () => undefined, idOf: () => undefined, allows: () => false };
  }

  const names = models.names.filter(permits);
  const ids = new Set(names.flatMap((name) => models.idOf?.(name) ?? []));

  return {
    names,
    select: (name) => (permits(name) ? models.select(name) : undefined),
    idOf: (name) => (permits(name) ? models.idOf?.(name) : undefined),
    allows: (modelId) => ids.has(modelId) && (models.allows?.(modelId) ?? true),
  };
}

/** Shared base, child role, then child extras. Blank sections are skipped. */
export function subAgentInstructions(params: {
  rules: string;
  base?: string | undefined;
  extra?: string | undefined;
}): string {
  const { rules, base = '', extra = '' } = params;

  return [base, rules, extra]
    .map((section) => section.trim())
    .filter(Boolean)
    .join('\n\n');
}
