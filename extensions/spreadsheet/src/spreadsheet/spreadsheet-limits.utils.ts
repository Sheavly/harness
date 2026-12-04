import {
  SPREADSHEET_MAX_CELL_CHARS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  SPREADSHEET_MAX_SHEETS,
  SPREADSHEET_TEXT_MAX_CHARS,
} from './spreadsheet.constants.js';
import type { SpreadsheetLimits } from './spreadsheet.types.js';

/** The caps a read is held to: sheets, rows, columns, characters of a cell, and of all (one past the core's cap). */
export function spreadsheetLimits(): SpreadsheetLimits {
  return {
    maxSheets: SPREADSHEET_MAX_SHEETS,
    maxRows: SPREADSHEET_MAX_ROWS,
    maxColumns: SPREADSHEET_MAX_COLUMNS,
    maxCellChars: SPREADSHEET_MAX_CELL_CHARS,
    maxChars: SPREADSHEET_TEXT_MAX_CHARS + 1,
  };
}
