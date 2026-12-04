import type { z } from 'zod';
import { MAX_REPORTED_ISSUES } from './action.constants.js';
import type { ActionContribution, ActionDefinition } from './action.types.js';

/**
 * An action whose handler is typed from its schemas: `input` is what `request` outputs and the
 * handler answers what `response` accepts. The host parses the body with `request` before it calls
 * the handler, so `input` is that parsed value; calling the contribution's handler directly with
 * something else is the caller's mistake.
 */
export function defineAction<TRequest extends z.ZodType, TResponse extends z.ZodType>(
  definition: ActionDefinition<TRequest, TResponse>,
): ActionContribution {
  const { name, request, response, handler } = definition;

  return {
    name,
    request,
    response,
    // The one cast: the host parsed `input` with `request` just before the call.
    handler: ({ input, signal }) => handler({ input: input as z.output<TRequest>, signal }),
  };
}

/**
 * The issues of a refused request as one line for the caller: each `path: message`, at most
 * `MAX_REPORTED_ISSUES` of them and a count of the rest. The messages are the extension's schema's
 * own; a value that failed is never copied in by this function.
 */
export function describeRequestIssues(issues: readonly z.core.$ZodIssue[]): string {
  const shown = issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`);
  const more = issues.length - shown.length;

  return more > 0 ? `${shown.join('; ')}; and ${String(more)} more` : shown.join('; ');
}

/** The path and code of each issue, never its message or input: for a log line about an answer. */
export function describeAnswerIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map((issue) => `${issue.path.join('.') || '(answer)'} (${issue.code})`)
    .join(', ');
}
