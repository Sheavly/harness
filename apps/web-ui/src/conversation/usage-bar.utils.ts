import type { UsageView } from '@sheavly/protocol/usage/usage.types';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { presentUsage } from '@sheavly/ui-runtime/presenters/present-usage.utils';
import type { PresentedView } from '@sheavly/ui-runtime/presenters/presenters.types';
import { DETAILS_KEY, STATUS_SEPARATOR, USAGE_KEY } from './conversation.constants.js';

const tokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** How full the fullest context window is, in whole percent, or nothing when no window is known. */
function contextPercent(usage: UsageView): number | undefined {
  const fills = usage.nodes.flatMap(({ context }) =>
    context?.used !== undefined && context.window !== undefined && context.window > 0
      ? [Math.min(1, context.used / context.window)]
      : [],
  );

  return fills.length === 0 ? undefined : Math.floor(Math.max(...fills) * 100);
}

/** The one line the status bar shows: how full the context is, what was used, what it cost. */
function summaryLine(usage: UsageView): string {
  const { total } = usage;
  const percent = contextPercent(usage);

  return [
    ...(percent === undefined ? [] : [`Context ${String(percent)}%`]),
    `${tokens.format(total.inputTokens + total.outputTokens)} tokens`,
    `$${total.estimatedCostUsd.toFixed(3)}`,
  ].join(STATUS_SEPARATOR);
}

/** A component as lines of text a status line holds: a `kv` is one line for each item, a progress none (its node is an id). */
function linesOf(component: ViewComponent): ViewComponent[] {
  switch (component.type) {
    case 'stack':
      return component.children.flatMap(linesOf);
    case 'kv':
      return component.items.flatMap(({ label, value }) =>
        typeof label === 'string' && typeof value === 'string'
          ? [{ type: 'text' as const, content: `${label}: ${value}` }]
          : [],
      );
    case 'progress':
      return [];
    default:
      return [component];
  }
}

/**
 * The usage as the status bar draws it: one compact line (`summary`), and the presenters' own
 * detail (the calls, tokens, cache and cost, and what the figures leave out) as lines of text
 * (`details`), which the page folds behind a toggle. Neither names a node.
 */
export function presentUsageBar(usage: UsageView): {
  summary: PresentedView;
  details: PresentedView;
} {
  const presented = presentUsage(usage);
  const summaryRoot: ViewComponent = { type: 'text', content: summaryLine(usage) };

  return {
    summary: { ...presented, key: USAGE_KEY, root: summaryRoot },
    details: {
      ...presented,
      key: DETAILS_KEY,
      root: { type: 'stack', gap: 'none', children: linesOf(presented.root) },
    },
  };
}
