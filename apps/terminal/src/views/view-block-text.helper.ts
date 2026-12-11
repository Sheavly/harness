import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import { viewsSnapshotOf } from '@sheavly/protocol/views/views.utils';
import { boundLogsOf } from '@sheavly/ui-runtime/live/bound-logs.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import { renderTextUi } from '@sheavly/ui-runtime/text/text-ui.utils';
import { terminalLine, terminalRows } from './safe-lines.utils.js';
import { COMMIT_MAX_ROWS } from './view-placer.constants.js';
import { clipRows, updatedNote } from './view-rows.utils.js';
import { REPLAY_NOT_FOLLOWED_NOTE, VIEW_BODY_INDENT, VIEW_FAILED_TEXT } from './views.constants.js';
import type { ViewChange } from './views.types.js';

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
 * styling. The first row is the label; every row after it is indented by `VIEW_BODY_INDENT`. The
 * view is validated and degraded by a runtime of its own, as a live one would be, at the `medium`
 * width class. Not the chat's drawing and not Ink: a replay is a line-oriented tool. A view the
 * runtime leaves out is one row saying it could not be drawn.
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
    // A replay reads a file: the node a log binds is not followed, whatever it did when it ran.
    const notFollowed = boundLogsOf(record.root).map(() => REPLAY_NOT_FOLLOWED_NOTE);

    return [label, ...[...body, ...notFollowed].map((row) => `${VIEW_BODY_INDENT}${row}`)];
  } finally {
    runtime.close();
  }
}

/**
 * A change of a view as the block a replay writes where the entry at `cursor` stands: a label that
 * says which entry did what (`— s4 patch (rev 3)`, built from the cursor, the revision and the
 * removal reason, which the protocol bounds), then the view as that entry left it, in the rows
 * `viewBlockOf` draws. A removal has no state to draw: its label ends with the view's own first
 * row, the attribution, so it says which view left.
 */
export function viewChangeBlockOf(params: { cursor: string; change: ViewChange }): string {
  const { cursor, change } = params;

  if (change.kind === 'removed') {
    const [label = VIEW_FAILED_TEXT] = viewRowsOf(change.record);

    return `— ${terminalLine(cursor)} removed (${terminalLine(change.reason)}) · ${label}`;
  }

  const head = `— ${terminalLine(cursor)} ${change.kind} (rev ${String(change.record.rev)})`;

  return `${head}\n${viewBlockOf({ record: change.record, updates: 0 })}`;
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
