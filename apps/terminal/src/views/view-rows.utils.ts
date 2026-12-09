/**
 * `rows` as they are when they fit `max`; when they do not, the first `max - 1` and a last row that
 * says how many were left out, so what is cut is never silent. `max` is at least one row.
 */
export function clipRows(params: { rows: readonly string[]; max: number }): string[] {
  const { rows } = params;
  const max = Math.max(1, params.max);

  if (rows.length <= max) return [...rows];

  const kept = max - 1;

  return [...rows.slice(0, kept), `… ${String(rows.length - kept)} more rows`];
}

/**
 * The rows drawn of views in order, in at most `max` rows, when `unseen` more views were not drawn
 * because the rows were enough: the first `max - 1` rows and a last that says what is left out, so
 * nothing is cut in silence. As `clipRows` when every view was drawn.
 */
export function clipDrawn(params: {
  rows: readonly string[];
  max: number;
  unseen: number;
}): string[] {
  const { rows, unseen } = params;
  const max = Math.max(1, params.max);

  if (unseen === 0) return clipRows({ rows, max });

  const kept = max - 1;
  const hidden = `… ${String(rows.length - kept)} more rows and ${String(unseen)} more views`;

  return [...rows.slice(0, kept), hidden];
}

/**
 * The plain note under a view written to the scrollback that changed `updates` times since it was
 * first drawn or last written, or nothing when it did not change: `(updated 3 times)`.
 */
export function updatedNote(updates: number): string {
  if (updates <= 0) return '';

  return `(updated ${String(updates)} ${updates === 1 ? 'time' : 'times'})`;
}
