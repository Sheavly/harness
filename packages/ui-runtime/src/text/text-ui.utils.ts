import { ATTRIBUTION_MARK } from '../attribution/attribution.constants.js';
import { attributionOf } from '../attribution/attribution.utils.js';
import type { ViewSurface } from '../catalogue/catalogue.types.js';
import type { LiveSources } from '../live/live.types.js';
import { liveReaderOf } from '../live/live-reader.utils.js';
import { renderTree } from '../render/render.utils.js';
import type { ResolvedView, UiRuntime } from '../runtime/runtime.types.js';
import { BLOCK_SEPARATOR, STATUS_SEPARATOR, TEXT_SURFACE_ORDER } from './text.constants.js';
import { textCatalogue } from './text-catalogue.utils.js';

/**
 * The text of one resolved view: its root drawn with the text catalogue, which is the protocol's
 * `viewText` of the resolved tree and nothing else (no frame, no title). A bound log shows the
 * lines the runtime holds for its source (`runtime.live()`, or `live` when the caller follows them
 * elsewhere), drawn through `sgrToRuns`; the text UI only reads them, so the caller follows the
 * sources it wants shown.
 */
export function viewTextOf(params: {
  view: ResolvedView;
  runtime: UiRuntime;
  live?: LiveSources;
}): string {
  const { view, runtime, live = runtime.live() } = params;

  return renderTree({
    catalogue: textCatalogue(),
    root: view.root,
    widthClass: runtime.widthClass(),
    live: liveReaderOf({ live, owner: view.owner }),
  });
}

function blockOf(params: { view: ResolvedView; runtime: UiRuntime }): string {
  const body = viewTextOf(params);
  const { label } = attributionOf(params.view);

  return body === '' ? label : `${label}\n${body}`;
}

/** A view on the status line: its text on one line, the parts joined as a degraded stack is. */
function statusLineOf(params: { view: ResolvedView; runtime: UiRuntime }): string {
  const parts = viewTextOf(params)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  return `${ATTRIBUTION_MARK} ${attributionOf(params.view).owner}: ${parts.join(STATUS_SEPARATOR)}`;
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
