// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { BUILTIN_DATE_FORMAT_IDS } from './spreadsheet.constants.ts';

/**
 * What of a format code is left once what is not a format letter is taken out: quoted text, text
 * in brackets (colours, locales, conditions and the elapsed-time brackets `[h]`, whose letters are
 * dropped with them), and the character after a backslash, an underscore or an asterisk. Only the
 * first section (the one for positive numbers) is kept. One pass, no backtracking.
 */
function formatLetters(code: string): string {
  let letters = '';
  let quoted = false;
  let bracketed = false;
  let skipNext = false;

  for (const character of code) {
    if (skipNext) skipNext = false;
    else if (quoted) quoted = character !== '"';
    else if (bracketed) bracketed = character !== ']';
    else if (character === '"') quoted = true;
    else if (character === '[') bracketed = true;
    else if (character === '\\' || character === '_' || character === '*') skipNext = true;
    else if (character === ';') break;
    else letters += character;
  }

  return letters;
}

/**
 * Whether a cell's number format shows a date or a time. A built-in format is one of the
 * specification's date ids; a custom one (a `numFmt` of the workbook) is a date when its code has a
 * year, month, day, hour or second letter outside quotes and brackets. That is the rule Excel's
 * own parsers use in short: it misses a format whose only date letter sits in a conditional
 * section after the first, and it takes `m` alone (a month or a minute) for a date.
 */
export function isDateFormat(params: { id: number; code: string | undefined }): boolean {
  const { id, code } = params;

  if (code === undefined) return BUILTIN_DATE_FORMAT_IDS.includes(id);

  return /[ymdhs]/iu.test(formatLetters(code));
}
