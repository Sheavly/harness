import type { NodeUsage, UsageFigures, UsageView } from '@sheavly/protocol/usage/usage.types';
import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { MAX_SHOWN_CONTEXTS, MAX_SHOWN_LINE_CHARS, VIEW_KEYS } from './presenters.constants.js';
import type { PresentedView } from './presenters.types.js';
import { presentedView, presentSafely } from './presented-view.utils.js';
import { shownTitle } from './shown-text.utils.js';

/** A count with its unit, in the one form a status line holds. */
const count = (value: number) => String(value);

/** What the calls cost: an estimate, said so, to the tenth of a cent. */
const dollars = (value: number) => `$${value.toFixed(3)}`;

/** The total as key/value lines: the calls, the tokens, the estimated cost. */
function figuresKv(total: UsageFigures): AuthoredComponent {
  return ui.kv({
    items: [
      { label: 'Model calls', value: count(total.calls) },
      { label: 'Input tokens', value: count(total.inputTokens) },
      { label: 'Output tokens', value: count(total.outputTokens) },
      { label: 'Cache read', value: count(total.cacheReadTokens) },
      { label: 'Cache written', value: count(total.cacheWriteTokens) },
      { label: 'Estimated cost', value: dollars(total.estimatedCostUsd) },
    ],
  });
}

/** What the figures leave out, said: calls with no usage reported or no price, and a turn that reported none. */
function gapNotes(total: UsageFigures): AuthoredComponent[] {
  const notes = [
    ...(total.missingUsageCalls > 0
      ? [`${count(total.missingUsageCalls)} calls reported no usage.`]
      : []),
    ...(total.unpricedCalls > 0 ? [`${count(total.unpricedCalls)} calls have no price.`] : []),
    ...(total.incomplete ? ['Some calls are missing from these figures.'] : []),
  ];

  return notes.map((content) => ui.text({ content, tone: 'warning', size: 'small' }));
}

/** How full a node's context window is: used of the window, which a node that knows both has. */
function contextProgress(usage: NodeUsage): AuthoredComponent | undefined {
  const { used, window } = usage.context ?? {};

  if (used === undefined || window === undefined || window === 0) return undefined;

  const done = Math.min(used, window);
  const node = shownTitle({ text: usage.node, maxChars: MAX_SHOWN_LINE_CHARS });

  // The percentage is the component's own to draw: the label names what is measured.
  return ui.progress({
    value: { done, total: window },
    label: `Context window (${node})`,
    state: 'running',
  });
}

/**
 * The usage as it stands as a status view: the total as `kv`, what it leaves out, and a
 * `progress` for each node whose context window is known (at most `MAX_SHOWN_CONTEXTS`, the rest
 * counted). Core components only. Pure; never throws: usage that is not what it claims to be (a
 * missing total, a count that is not a number) is a view that says it could not be shown.
 */
export function presentUsage(usage: UsageView): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.usage,
    surface: 'status',
    present: () => usageView(usage),
  });
}

/** The usage itself, which throws on usage that is not usage: `presentUsage` guards it. */
function usageView(usage: UsageView): PresentedView {
  const bars = usage.nodes.flatMap((node) => contextProgress(node) ?? []);
  const left = bars.length - MAX_SHOWN_CONTEXTS;

  return presentedView({
    key: VIEW_KEYS.usage,
    surface: 'status',
    build: () =>
      ui.stack(
        figuresKv(usage.total),
        ...gapNotes(usage.total),
        ...bars.slice(0, MAX_SHOWN_CONTEXTS),
        left > 0 &&
          ui.text({ content: `${count(left)} more context windows are not shown.`, tone: 'muted' }),
      ),
  });
}
