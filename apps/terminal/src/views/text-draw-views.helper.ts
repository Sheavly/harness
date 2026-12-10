import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { viewTextOf } from '@sheavly/ui-runtime/text/text-ui.utils';
import { terminalRows } from './safe-lines.utils.js';
import { VIEW_BODY_INDENT } from './views.constants.js';

/**
 * The rows `views` take as plain text, shaped like the views footer's `draw` so a screen with no
 * styling (the plain line chat) can use the same footer: each view under its attribution label,
 * then its canonical text from the UI runtime's text catalogue, a blank row between views. Every
 * body row, the first too, is indented by `VIEW_BODY_INDENT` on top of the indent the text form
 * gives it (a line after the first of a text has two spaces of its own, a nested list more), so
 * the first row of a text is at two columns and a later one at four or more, and the label is the
 * only row of a view at column 0: a view's text cannot pass for the harness's own line (a prompt,
 * a reply, a notice). Every row is escaped the way the Ink views' text is (`terminalRows`), so nothing a view
 * says reaches the output as a control. The protocol's `viewText` has already removed the
 * controls, escapes, bidi and invisible characters of a text, and a carriage return drops what
 * precedes it on its line, so those characters are gone and are not shown as codes: only what the
 * label and the rest of the text still hold is. A row is not wrapped: the terminal does that.
 */
export function drawViewsAsText(params: {
  runtime: UiRuntime;
  views: readonly ResolvedView[];
}): string[] {
  const { runtime, views } = params;

  return views.flatMap((view, at) => [...(at === 0 ? [] : ['']), ...blockRows({ view, runtime })]);
}

function blockRows(params: { view: ResolvedView; runtime: UiRuntime }): string[] {
  const body = viewTextOf(params);
  const { label } = attributionOf(params.view);

  if (body === '') return terminalRows(label);

  return [...terminalRows(label), ...terminalRows(body).map(indented)];
}

/** A body row after the indent; a blank row stays blank, so no row ends in white space. */
function indented(row: string): string {
  return row === '' ? row : `${VIEW_BODY_INDENT}${row}`;
}
