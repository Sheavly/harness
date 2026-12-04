// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  CELL_TYPE_BOOLEAN,
  CELL_TYPE_INLINE,
  CELL_TYPE_SHARED,
  EXCEL_EPOCH_1900_DAYS,
  EXCEL_EPOCH_1904_DAYS,
  EXCEL_LAST_SERIAL,
  EXCEL_LEAP_BUG_SERIAL,
  SECONDS_PER_DAY,
} from './spreadsheet.constants.ts';
import type { RawCell, SharedStrings } from './spreadsheet.types.ts';
import { cellText } from './cell-text.utils.ts';

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** `HH:MM:SS` of a count of seconds into a day. */
function clockOf(seconds: number): string {
  const rest = seconds % 3600;

  return `${twoDigits(Math.floor(seconds / 3600))}:${twoDigits(Math.floor(rest / 60))}:${twoDigits(rest % 60)}`;
}

/**
 * An Excel serial number as an ISO date (`2024-03-05`), with the time when it has one
 * (`2024-03-05T14:30:00`), or only the time (`14:30:00`) for a serial below one in the 1900 system.
 * `undefined` for a serial that is no date (not finite, negative, past the year 9999, or zero with
 * no time): the caller shows the number as stored. Excel's 1900 system counts a 29 February 1900
 * that never was (serial 60, shown as it is) and so is one day off before it; the 1904 system
 * starts at 1904-01-01.
 */
function excelDateText(params: { serial: number; date1904: boolean }): string | undefined {
  const { serial, date1904 } = params;

  if (!Number.isFinite(serial) || serial < 0 || serial > EXCEL_LAST_SERIAL) return undefined;

  let whole = Math.floor(serial);
  let seconds = Math.round((serial - whole) * SECONDS_PER_DAY);

  if (seconds === SECONDS_PER_DAY) {
    whole += 1;
    seconds = 0;
  }

  if (!date1904 && whole === 0) return seconds === 0 ? undefined : clockOf(seconds);

  const date = datePart({ whole, date1904 });
  const time = seconds === 0 ? '' : `T${clockOf(seconds)}`;

  return `${date}${time}`;
}

/**
 * `YYYY-MM-DD` of a count of days since 1970-01-01 in the proleptic Gregorian calendar, by integer
 * arithmetic (Howard Hinnant's `civil_from_days`): no `Date`, no time zone, nothing that reads a clock.
 */
function isoDateOfDays(days: number): string {
  const shifted = days + 719_468;
  const era = Math.floor(shifted / 146_097);
  const dayOfEra = shifted - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthIndex = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthIndex + 2) / 5) + 1;
  const month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);

  return `${String(year).padStart(4, '0')}-${twoDigits(month)}-${twoDigits(day)}`;
}

/** The date of a whole serial. */
function datePart(params: { whole: number; date1904: boolean }): string {
  const { whole, date1904 } = params;

  if (!date1904 && whole === EXCEL_LEAP_BUG_SERIAL) return '1900-02-29';

  // Before the phantom leap day the 1900 count starts a day earlier (serial 1 is 1900-01-01).
  const offset = !date1904 && whole < EXCEL_LEAP_BUG_SERIAL ? 1 : 0;
  const epoch = date1904 ? EXCEL_EPOCH_1904_DAYS : EXCEL_EPOCH_1900_DAYS + offset;

  return isoDateOfDays(epoch + whole);
}

/** What a cell with a number in it shows: an ISO date when its format is a date and the number is one, else the number as stored. */
function numberText(params: { value: string; isDate: boolean; date1904: boolean }): string {
  const { value, isDate, date1904 } = params;

  if (!isDate) return value;

  return excelDateText({ serial: Number(value), date1904 }) ?? value;
}

/** The text a cell's value gives, by its type, before it is cleaned. */
function valueText(params: {
  cell: RawCell;
  shared: SharedStrings;
  isDate: boolean;
  date1904: boolean;
}): string {
  const { cell, shared, isDate, date1904 } = params;
  const value = cell.value.trim();

  if (cell.type === CELL_TYPE_SHARED) {
    const index = Number(value);

    return Number.isInteger(index) && index >= 0 ? (shared.strings[index] ?? '') : '';
  }

  if (cell.type === CELL_TYPE_INLINE) return cell.inline;

  if (cell.type === CELL_TYPE_BOOLEAN) {
    if (value === '1') return 'TRUE';

    return value === '0' ? 'FALSE' : value;
  }

  // `str` (a formula's text), `e` (an error as Excel writes it) and `d` (an ISO date) show as written.
  if (cell.type === 'str' || cell.type === 'e' || cell.type === 'd') return cell.value;

  return value === '' ? '' : numberText({ value, isDate, date1904 });
}

/**
 * What a cell shows, as one clean field. A formula is never evaluated: a cell shows the value the
 * workbook cached for it (a number as stored, a text, a boolean as TRUE or FALSE, an error as
 * Excel writes it, a date as ISO when its number format is a date), and a cell that has no cached
 * value shows its formula as text with a leading `=`, which is how a workbook written by a script
 * that never calculated it can still be read. Rich text is its runs joined; a hyperlink is its
 * cell's text only (nothing is fetched). The result is cut to `maxCellChars`.
 */
export function cellShows(params: {
  cell: RawCell;
  shared: SharedStrings;
  isDate: boolean;
  date1904: boolean;
  maxCellChars: number;
}): string {
  const { cell, shared, isDate, date1904, maxCellChars } = params;
  const shown = valueText({ cell, shared, isDate, date1904 });
  const raw = shown === '' && cell.formula !== '' ? `=${cell.formula}` : shown;

  return cellText({ raw, maxChars: maxCellChars });
}
