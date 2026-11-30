import type { ContextFill, UsageFigures } from '@sheavly/protocol/usage/usage.types';
import { contextWindowLabel } from '@sheavly/protocol/model/model.utils';

function tokens(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(1)}k`;

  return `${(value / 1_000_000).toFixed(1)}m`;
}

function percentage(params: { used: number | undefined; window: number | undefined }): string {
  const { used, window } = params;

  if (window === undefined || used === undefined) return '';

  return ` (${String(Math.round((used / window) * 100))}%)`;
}

/**
 * Whether the backend has counted no model call and knows of none it missed (an older conversation's
 * calls before the backend counted are not counted, and say so with `incomplete`): the context is
 * then known to be empty.
 */
function noCallYet(usage: UsageFigures | undefined): boolean {
  return usage?.calls === 0 && !usage.incomplete && usage.missingUsageCalls === 0;
}

/**
 * Last-call context measurement alongside cumulative cost. A context nobody measured is `?`, never
 * zero, except before the first model call of a conversation, when it is known to be zero, and
 * then it is shown against the window the backend will use, once it says which.
 */
export function usageText(params: {
  context: ContextFill | undefined;
  usage: UsageFigures | undefined;
}): string {
  const { context, usage } = params;
  const empty = noCallYet(usage);
  const known = context?.used;
  const counted = known ?? (empty ? 0 : undefined);
  const used = counted === undefined ? '?' : tokens(counted);
  const window = context?.window;
  const capacity = window === undefined ? '' : ` / ${contextWindowLabel(window)}`;
  // Before the first call nothing was read from the cache, as nothing was in the context.
  const cached = context?.cached ?? (empty ? 0 : undefined);
  const cache = cached === undefined ? '' : ` · cache ${tokens(cached)}`;
  const measured = `context ${used}${capacity}${percentage({ used: counted, window })}${cache}`;

  if (!usage || usage.calls === 0 || usage.incomplete || usage.missingUsageCalls > 0) {
    return measured;
  }

  if (usage.unpricedCalls > 0) return measured;

  return `${measured} · ~$${usage.estimatedCostUsd.toFixed(4)}`;
}
