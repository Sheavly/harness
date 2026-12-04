// Part of what the worker thread runs: this file imports nothing, so Node can run it from source.

/**
 * What the model reads when a workbook has no sheet to show (no sheet, or none that could be read):
 * a fixed line, nothing else of the file.
 * @system-prompt-review
 */
export const WORKBOOK_EMPTY_LINE = 'This workbook has no sheet with readable cell values.';

/**
 * What the model reads when a workbook could not be read this time (the readers were busy, or the
 * read ran out of time or memory) and it will be tried again, so the model does not take the file
 * for unreadable or empty: a fixed line, nothing of the file.
 * @system-prompt-review
 */
export const SPREADSHEET_RETRY_LINE =
  'This workbook could not be read right now; it will be tried again on the next turn.';

/**
 * The line under the marker of a sheet with no cell values.
 * @system-prompt-review
 */
export const SHEET_EMPTY_LINE = '--- this sheet has no cell values ---';

/**
 * A sheet's name as the model reads it: JSON-quoted, so a quote, a backslash or a line break in an
 * untrusted name is escaped and the name cannot end its line or its quotes early, and cut to
 * `limit` characters with an ellipsis.
 * @system-prompt-review
 */
export function renderSheetName(params: { name: string; limit: number }): string {
  const { name, limit } = params;
  const chars = Array.from(name);
  const shown = chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : name;

  return JSON.stringify(shown);
}

/**
 * The first line of a workbook's text: how many sheets it lists and, when only the first ones are
 * read, how many.
 * @system-prompt-review
 */
export function renderWorkbookHeader(params: { sheets: number; readSheets: number }): string {
  const { sheets, readSheets } = params;

  if (readSheets >= sheets) return `Excel workbook, sheet count: ${String(sheets)}.`;

  return `Excel workbook, sheet count: ${String(sheets)}; only the first ${String(readSheets)} are read.`;
}

/**
 * The line before the rows of one sheet, and the lines that stand for a sheet that has none.
 * `quotedName` is `renderSheetName`'s.
 * @system-prompt-review
 */
export function renderSheetMarker(params: {
  index: number;
  total: number;
  quotedName: string;
  kind: 'shown' | 'hidden' | 'unreadable' | 'not read';
}): string {
  const { index, total, quotedName, kind } = params;
  const place = `sheet ${String(index)} of ${String(total)}: ${quotedName}`;

  if (kind === 'hidden') return `--- ${place} is hidden and is not shown ---`;

  if (kind === 'unreadable') return `--- ${place} could not be read ---`;

  if (kind === 'not read')
    return `--- ${place} is not read: the workbook is larger than the limits allow ---`;

  return `--- ${place} ---`;
}

/**
 * The note after a sheet that has more than is shown: how many rows and columns are left out, and
 * the limits.
 * @system-prompt-review
 */
export function renderOmittedNote(params: {
  rows: number;
  columns: number;
  maxRows: number;
  maxColumns: number;
}): string {
  const { rows, columns, maxRows, maxColumns } = params;
  const parts = [
    ...(rows > 0 ? [`${String(rows)} more rows`] : []),
    ...(columns > 0 ? [`${String(columns)} more columns`] : []),
  ];

  return `--- ${parts.join(' and ')} not shown (limits: ${String(maxRows)} rows, ${String(maxColumns)} columns per sheet) ---`;
}

/**
 * The note that some of the workbook's shared strings were not read, so some cells are empty here.
 * @system-prompt-review
 */
export const STRINGS_LIMIT_NOTE =
  '--- some text cells of this workbook are shown empty: it has more text than the limits allow ---';

/**
 * The note after the last sheet read when the workbook lists more sheets than are read.
 * @system-prompt-review
 */
export function renderSheetsOmittedNote(params: { omitted: number; maxSheets: number }): string {
  return `--- ${String(params.omitted)} more sheets are not read (limit: ${String(params.maxSheets)}) ---`;
}
