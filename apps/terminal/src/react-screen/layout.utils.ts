import {
  CURSOR_MARKER,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui';
import { STATUS_DROPPED } from '../tui/status.constants.js';
import { APPROVAL_UNFIT_HINTS } from './react-screen.constants.js';
import type { EditorFrame, LiveLayout, ReactScreenProps } from './react-screen.types.js';

/** Removes editor-private markers while retaining ANSI styling and the real input caret. */
export function editorFrame(lines: string[]): EditorFrame {
  let cursor: EditorFrame['cursor'];
  const clean = lines.map((line, y) => {
    const marker = line.indexOf(CURSOR_MARKER);

    if (marker >= 0) cursor = { x: visibleWidth(line.slice(0, marker)), y };

    return line
      .replaceAll(CURSOR_MARKER, '')
      .replaceAll('\u001b_pi:fc\u0007', '')
      .replaceAll('\u001b_pi:/fc\u0007', '');
  });

  return { lines: clean, cursor };
}

/** One physical row per static item avoids Ink's tall-item scrollback path. */
export function transcriptRows(params: { text: string; columns: number }): string[] {
  const { text, columns } = params;

  return wrapTextWithAnsi(text, Math.max(1, columns));
}

function rowsOf(params: { text: string; columns: number }): string[] {
  if (!params.text) return [];

  return transcriptRows(params);
}

/**
 * The queue's rows, each cut to the width with `…` (a message is never cut mid-word with no sign),
 * and no more than `budget`: the count row stays first, and a cut shows `…` in the last row.
 */
function queueRows(params: { text: string; columns: number; budget: number }): string[] {
  const { text, columns, budget } = params;

  if (text === '' || budget <= 0) return [];

  const rows = text.split('\n').map((row) => truncateToWidth(row, Math.max(1, columns), '…'));

  if (rows.length <= budget) return rows;
  if (budget === 1) return rows.slice(0, 1);

  return [...rows.slice(0, budget - 1), '…'];
}

/** The longest of `APPROVAL_UNFIT_HINTS` that fits `columns`: whole words, never a cut one. */
function unfitHint(columns: number): string {
  return APPROVAL_UNFIT_HINTS.find((hint) => visibleWidth(hint) <= columns) ?? STATUS_DROPPED;
}

/** Reserves a row outside Ink's live frame; an incomplete approval preview cannot be confirmed. */
export function liveLayout(props: ReactScreenProps): LiveLayout {
  const { columns, rows, editor } = props;
  const capacity = Math.max(0, rows - 2);
  const approval = rowsOf({ text: props.approval, columns });
  // A waiting approval keeps one row, so it or its "does not fit" hint is never squeezed out by
  // the editor, which would leave Enter blocked with no explanation.
  const editorCapacity = approval.length > 0 ? Math.max(0, capacity - 1) : capacity;
  const editorLines = editor.lines.slice(0, Math.min(editor.lines.length, editorCapacity));
  const available = Math.max(0, capacity - editorLines.length);
  const approvalFits = approval.length <= available;
  const beforeEditor = approval.slice(0, available);

  const hint = unfitHint(columns);

  if (!approvalFits && beforeEditor.length > 0) beforeEditor[beforeEditor.length - 1] = hint;

  const statusNotice = !approvalFits && beforeEditor.length === 0 ? hint : undefined;

  const remaining = Math.max(0, available - beforeEditor.length);
  const tail = rowsOf({ text: props.live, columns });
  const below = queueRows({ text: props.queue, columns, budget: remaining });
  // The live views come after the approval, the editor and the queue and before the reply's tail,
  // which is the least stable of them.
  const viewBudget = Math.max(0, remaining - below.length);
  const shownViews = (props.views ?? []).slice(0, viewBudget);
  const tailBudget = Math.max(0, remaining - below.length - shownViews.length);
  // The unfinished reply sits above the status line: when its block is drawn as Markdown and
  // committed to the scrollback, it prints in the place the raw text held, so nothing moves.
  const shownTail = tailBudget > 0 ? tail.slice(-tailBudget) : [];
  const lines = [...below, ...beforeEditor, ...editorLines];
  const above = shownTail.length + shownViews.length;
  const cursor =
    editor.cursor && editor.cursor.y < editorLines.length
      ? {
          x: editor.cursor.x,
          y: above + below.length + beforeEditor.length + editor.cursor.y + 1,
        }
      : undefined;

  return { tail: shownTail, views: shownViews, lines, cursor, approvalFits, statusNotice };
}
