import {
  ATTRIBUTION_MARK,
  TITLE_SEPARATOR,
} from '@sheavly/ui-runtime/attribution/attribution.constants';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { cutLine } from './safe-lines.utils.js';
import {
  NO_PANELS_SAID,
  PANELS_LISTED_MAX,
  PANEL_ENTRY_CELLS,
  PANEL_KEY_CELLS,
  PANEL_TARGET_CELLS,
  PANEL_TARGET_SEPARATOR,
} from './panel-list.constants.js';

/** The panels in the order they were put, which is the order `/views` numbers them in. */
export function panelsInOrder(panels: readonly ResolvedView[]): ResolvedView[] {
  return [...panels].sort((first, second) => first.placedAt - second.placedAt);
}

/**
 * The name of the extension that owns `view`, or `harness`, as a user types it before the key: an
 * extension named `harness` and the harness itself have the same one (the list tells them apart,
 * `extension harness`), so `harness/<key>` that names both is refused as ambiguous: `/views <n>`.
 */
function ownerNameOf(view: ResolvedView): string {
  return view.owner.by === 'harness' ? 'harness' : view.owner.extension;
}

/** One entry of the list: `N. ⬡ owner — title [key]`, one line however hostile the owner, title and key. */
function entryOf(params: { view: ResolvedView; number: number }): string {
  const { view, number } = params;
  const { owner, title } = attributionOf(view);
  const head = cutLine({
    text: `${String(number)}. ${ATTRIBUTION_MARK} ${owner}${title === undefined ? '' : `${TITLE_SEPARATOR}${title}`}`,
    columns: PANEL_ENTRY_CELLS,
  });
  const key = cutLine({ text: view.key, columns: PANEL_KEY_CELLS });

  return `${head} [${key}]`;
}

/**
 * What `/views` prints: the panels numbered in `panels`' order, at most `PANELS_LISTED_MAX` and a
 * count of the rest, each entry one line (the owner, title and key are an extension's and are shown
 * as visible codes where they hold odd characters, and cut). `panels` are in order already.
 */
export function listPanels(panels: readonly ResolvedView[]): string {
  if (panels.length === 0) return NO_PANELS_SAID;

  const listed = panels
    .slice(0, PANELS_LISTED_MAX)
    .map((view, at) => ` ${entryOf({ view, number: at + 1 })}`);
  const more = panels.length - listed.length;

  return [
    `Panels (${String(panels.length)}):`,
    ...listed,
    ...(more > 0 ? [` … ${String(more)} more`] : []),
    '/views <n>, /views <key> or /views <extension>/<key> draws one.',
  ].join('\n');
}

/** What was typed after `/views`, as one short line for a refusal to repeat. */
function typedOf(target: string): string {
  return cutLine({ text: target, columns: PANEL_TARGET_CELLS });
}

/**
 * The panels with `key`, only `owner`'s when it is given: its name as typed (`harness` is the
 * harness's own panels and an extension named `harness`) or as the list shows it.
 */
function panelsKeyed(params: {
  panels: readonly ResolvedView[];
  key: string;
  owner?: string;
}): ResolvedView[] {
  const { panels, key, owner } = params;

  return panels.filter(
    (view) =>
      view.key === key &&
      (owner === undefined || ownerNameOf(view) === owner || attributionOf(view).owner === owner),
  );
}

/**
 * The panel `target` names among `panels` (in order): a number is a position in the list, `<key>`
 * a panel's key and `<extension>/<key>` the key of that extension's panel. A number that is no
 * position is tried as a key, since a key may be all digits. A target that names none or more than
 * one is a line to print, never an error; `/views <n>` always names one.
 */
export function pickPanel(params: {
  panels: readonly ResolvedView[];
  target: string;
}): { view: ResolvedView } | { said: string } {
  const { panels, target } = params;

  if (panels.length === 0) return { said: NO_PANELS_SAID };

  const isNumber = /^\d+$/.test(target);
  const position = isNumber ? panels[Number(target) - 1] : undefined;

  if (position) return { view: position };

  const separator = target.indexOf(PANEL_TARGET_SEPARATOR);
  const matching =
    separator < 0
      ? panelsKeyed({ panels, key: target })
      : panelsKeyed({
          panels,
          key: target.slice(separator + 1),
          owner: target.slice(0, separator),
        });
  const [first, ...others] = matching;

  if (first && others.length === 0) return { view: first };

  if (first) {
    // `<extension>/<key>` only tells them apart when their owners are named differently.
    const apart = new Set(matching.map(ownerNameOf)).size > 1;

    return {
      said: `The key "${typedOf(target)}" is in ${String(matching.length)} panels: use /views <n>${apart ? ' or /views <extension>/<key>' : ''}.`,
    };
  }

  if (isNumber) {
    const count = `${String(panels.length)} ${panels.length === 1 ? 'panel' : 'panels'}`;

    return { said: `No panel ${typedOf(target)} (${count}). /views lists them.` };
  }

  return { said: `No panel "${typedOf(target)}". /views lists them.` };
}
