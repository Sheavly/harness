import { visibleWidth } from '@earendil-works/pi-tui';
import { ATTRIBUTION_MARK } from '@sheavly/ui-runtime/attribution/attribution.constants';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { viewTextOf } from '@sheavly/ui-runtime/text/text-ui.utils';
import type { SafeText } from '../render/terminal-text.types.js';
import { cutLine, terminalLine } from './safe-lines.utils.js';
import {
  BODY_DOT,
  FLASH_MORE_MARK,
  FLASH_TITLE_END,
  SEGMENT_DOT,
  STATUS_VIEW_OWNER_END,
  UNCUT,
} from './status-views.constants.js';

/**
 * `⬡ owner: detail` at most `maxCells` wide and one line, then `suffix`, which is never cut, or
 * none. The detail is shown as visible codes where it holds control, bidi, zero-width or look-alike
 * characters (`terminalLine`), with the status line's own separator dot made another so it cannot
 * draw a segment boundary. The owner is never cut, so a segment whose attribution `⬡ owner:` and
 * suffix alone are wider than `maxCells` is not made at all: an owner cut short could be read as
 * another's. When it leaves no room for the detail the segment is the owner alone. A detail that
 * must be cut and would keep fewer than `minCells` cells (the `…` counted) is no segment either.
 */
function segmentText(params: {
  view: ResolvedView;
  detail: string;
  maxCells: number;
  suffix: string;
  minCells: number;
}): SafeText | undefined {
  const { view, maxCells, suffix, minCells } = params;
  const detail = terminalLine(params.detail.replaceAll(SEGMENT_DOT, BODY_DOT));
  const head = `${ATTRIBUTION_MARK} ${attributionOf(view).owner}`;
  const owner = cutLine({ text: head, columns: UNCUT });
  const attribution = `${owner}${STATUS_VIEW_OWNER_END.trimEnd()}${suffix}`;

  if (visibleWidth(attribution) > maxCells) return undefined;

  const room = maxCells - visibleWidth(`${owner}${STATUS_VIEW_OWNER_END}${suffix}`);

  const ownerAlone = () => cutLine({ text: `${owner}${suffix}`, columns: UNCUT });

  if (detail === '') return ownerAlone();

  if (minCells > 0 && room < minCells && visibleWidth(detail) > room) return undefined;

  if (room < 1) return ownerAlone();

  const shown = cutLine({
    text: `${head}${STATUS_VIEW_OWNER_END}${detail}`,
    columns: maxCells - visibleWidth(suffix),
  });

  return cutLine({ text: `${shown}${suffix}`, columns: UNCUT });
}

/**
 * A status view as the text of one status-line segment, `⬡ owner: text`, from the view's
 * canonical text (`viewTextOf`), or none when the owner does not fit `maxCells` (see `segmentText`).
 * With `minCells`, a text that has to be cut is shown only if it keeps that many cells.
 */
export function statusViewText(params: {
  view: ResolvedView;
  runtime: UiRuntime;
  maxCells: number;
  minCells?: number;
}): SafeText | undefined {
  const { view, runtime, maxCells, minCells = 0 } = params;

  return segmentText({
    view,
    detail: viewTextOf({ view, runtime }),
    maxCells,
    suffix: '',
    minCells,
  });
}

/**
 * A notification as the text of the status line's flash, `⬡ owner: title — text`, with ` +N` after
 * it when `more` others are live. The count is never cut; the title and text are, as a status
 * view's text is. None when the owner and the count do not fit `maxCells`. With `minCells`, a text
 * that has to be cut is shown only if it keeps that many cells.
 */
export function flashText(params: {
  view: ResolvedView;
  runtime: UiRuntime;
  maxCells: number;
  more: number;
  minCells?: number;
}): SafeText | undefined {
  const { view, runtime, maxCells, more, minCells = 0 } = params;
  const { title } = attributionOf(view);
  const body = viewTextOf({ view, runtime });
  const detail = [title, body].filter((part) => part !== undefined && part.trim() !== '');

  return segmentText({
    view,
    detail: detail.join(FLASH_TITLE_END),
    maxCells,
    suffix: more > 0 ? `${FLASH_MORE_MARK}${String(more)}` : '',
    minCells,
  });
}
