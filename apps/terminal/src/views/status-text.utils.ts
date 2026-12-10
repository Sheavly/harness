import { visibleWidth } from '@earendil-works/pi-tui';
import { ATTRIBUTION_MARK } from '@sheavly/ui-runtime/attribution/attribution.constants';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { viewTextOf } from '@sheavly/ui-runtime/text/text-ui.utils';
import type { SafeText } from '../render/terminal-text.types.js';
import { cutLine, terminalLine } from './safe-lines.utils.js';
import { BODY_DOT, SEGMENT_DOT, STATUS_VIEW_OWNER_END, UNCUT } from './status-views.constants.js';

/**
 * A status view as the text of one status-line segment, `⬡ owner: text` at most `maxCells` wide
 * and one line, from the view's canonical text (`viewTextOf`). The text is shown as visible codes
 * where it holds control, bidi, zero-width or look-alike characters (`terminalLine`), with the
 * status line's own separator dot made another so it cannot draw a segment boundary. The owner is
 * never cut, so a segment whose attribution `⬡ owner:` alone is wider than `maxCells` is not made
 * at all: an owner cut short could be read as another's. When it leaves no room for the text the
 * segment is the owner alone.
 */
export function statusViewText(params: {
  view: ResolvedView;
  runtime: UiRuntime;
  maxCells: number;
}): SafeText | undefined {
  const { view, runtime, maxCells } = params;
  const text = terminalLine(viewTextOf({ view, runtime }).replaceAll(SEGMENT_DOT, BODY_DOT));
  const head = `${ATTRIBUTION_MARK} ${attributionOf(view).owner}`;
  const owner = cutLine({ text: head, columns: UNCUT });

  if (visibleWidth(`${owner}${STATUS_VIEW_OWNER_END.trimEnd()}`) > maxCells) return undefined;

  const room = maxCells - visibleWidth(`${owner}${STATUS_VIEW_OWNER_END}`);

  if (text === '' || room < 1) return owner;

  return cutLine({ text: `${head}${STATUS_VIEW_OWNER_END}${text}`, columns: maxCells });
}
