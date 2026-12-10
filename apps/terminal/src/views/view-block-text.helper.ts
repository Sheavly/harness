import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import { viewsSnapshotOf } from '@sheavly/protocol/views/views.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import { renderTextUi } from '@sheavly/ui-runtime/text/text-ui.utils';
import { terminalRows } from './safe-lines.utils.js';
import { COMMIT_MAX_ROWS } from './view-placer.constants.js';
import { clipRows, updatedNote } from './view-rows.utils.js';
import { VIEW_BODY_INDENT, VIEW_FAILED_TEXT } from './views.constants.js';

/** A feed that holds one view as a snapshot and nothing after it. */
function feedOf(record: ViewRecord): ViewFeed {
  const snapshot = viewsSnapshotOf({ views: { views: [record] }, cursor: 's0', at: 0 });

  return {
    subscribe(listener) {
      listener({ type: 'snapshot', snapshot });

      return () => undefined;
    },
    requestSnapshot: () => undefined,
  };
}

/**
 * The rows of one view as plain text: its attribution label and its text (the runtime's text UI,
 * which is the reference text rendering), every row escaped as the views escape theirs, with no
 * styling. The first row is the label; every row after it is indented by `VIEW_BODY_INDENT`. The view is validated and degraded by a runtime of its own, as a live one would be, at
 * the `medium` width class. Not the chat's drawing and not Ink: a replay is a line-oriented tool.
 * A view the runtime leaves out is one row saying it could not be drawn.
 */
function viewRowsOf(record: ViewRecord): string[] {
  const runtime = createUiRuntime({
    feed: feedOf(record),
    capabilities: { components: [], surfaces: [] },
    widthClass: 'medium',
  });

  try {
    const text = renderTextUi(runtime);

    if (text === '') return [VIEW_FAILED_TEXT];

    const [label = VIEW_FAILED_TEXT, ...body] = terminalRows(text);

    return [label, ...body.map((row) => `${VIEW_BODY_INDENT}${row}`)];
  } finally {
    runtime.close();
  }
}

/**
 * One view as the block a replay writes where the view sits: at most `COMMIT_MAX_ROWS` rows, a last
 * one saying how many were left out, and `(updated N times)` under it when the view changed
 * (`updatedNote`, which the chat writes too).
 */
export function viewBlockOf(params: { record: ViewRecord; updates: number }): string {
  const rows = clipRows({ rows: viewRowsOf(params.record), max: COMMIT_MAX_ROWS });
  const note = updatedNote(params.updates);

  return (note === '' ? rows : [...rows, note]).join('\n');
}
