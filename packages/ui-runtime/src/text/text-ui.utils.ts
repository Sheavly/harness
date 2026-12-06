import { safeLabel } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewSurface } from '../catalogue/catalogue.types.js';
import { renderTree } from '../render/render.utils.js';
import type { ResolvedView, UiRuntime } from '../runtime/runtime.types.js';
import {
  ATTRIBUTION_MARK,
  BLOCK_SEPARATOR,
  STATUS_SEPARATOR,
  TEXT_SURFACE_ORDER,
  TITLE_SEPARATOR,
} from './text.constants.js';
import { textCatalogue } from './text-catalogue.utils.js';

/**
 * The text of one resolved view: its root drawn with the text catalogue, which is the protocol's
 * `viewText` of the resolved tree and nothing else (no frame, no title).
 */
export function viewTextOf(params: { view: ResolvedView; runtime: UiRuntime }): string {
  const { view, runtime } = params;

  return renderTree({
    catalogue: textCatalogue(),
    root: view.root,
    widthClass: runtime.widthClass(),
  });
}

function ownerNameOf(view: ResolvedView): string {
  return view.owner.by === 'harness' ? 'harness' : view.owner.extension;
}

/** `⬡ build`, or `⬡ build — Title`: the frame a view cannot remove, naming who it belongs to. */
function frameOf(view: ResolvedView): string {
  const title = view.title === undefined ? '' : `${TITLE_SEPARATOR}${safeLabel(view.title)}`;

  return `${ATTRIBUTION_MARK} ${ownerNameOf(view)}${title}`;
}

function blockOf(params: { view: ResolvedView; runtime: UiRuntime }): string {
  const body = viewTextOf(params);

  return body === '' ? frameOf(params.view) : `${frameOf(params.view)}\n${body}`;
}

/** A view on the status line: its text on one line, the parts joined as a degraded stack is. */
function statusLineOf(params: { view: ResolvedView; runtime: UiRuntime }): string {
  const parts = viewTextOf(params)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  return `${ATTRIBUTION_MARK} ${ownerNameOf(params.view)}: ${parts.join(STATUS_SEPARATOR)}`;
}

/**
 * One surface as text. The transcript, the panels and the notifications are each view's frame
 * and its canonical text, views a blank line apart in the order the runtime keeps; the status is
 * one line, each status view's text on it. Empty when nothing is placed there.
 */
export function surfaceText(params: { runtime: UiRuntime; surface: ViewSurface }): string {
  const { runtime, surface } = params;
  const views = runtime.views(surface);

  if (surface === 'status') {
    return views.map((view) => statusLineOf({ view, runtime })).join(STATUS_SEPARATOR);
  }

  return views.map((view) => blockOf({ view, runtime })).join(BLOCK_SEPARATOR);
}

/**
 * Every surface of the runtime as text, the reference text UI (spec §11.2): the plain terminal
 * draws this. The surfaces a UI does not draw have nothing on them, since the runtime placed their
 * views elsewhere.
 */
export function renderTextUi(runtime: UiRuntime): string {
  return TEXT_SURFACE_ORDER.map((surface) => surfaceText({ runtime, surface }))
    .filter((text) => text !== '')
    .join(BLOCK_SEPARATOR);
}
