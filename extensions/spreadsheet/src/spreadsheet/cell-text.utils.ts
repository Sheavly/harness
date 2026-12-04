// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { CELL_ELLIPSIS, CELL_WHITESPACE_PATTERN } from './spreadsheet.constants.ts';

/**
 * What a cell shows as one field of one line: line breaks and tabs become a single space (a cell
 * can never start a line of its own or add a field), and a text past `maxChars` is cut with an
 * ellipsis in the last place, so the model sees that it is cut.
 */
export function cellText(params: { raw: string; maxChars: number }): string {
  const { raw, maxChars } = params;
  const flat = raw.replace(CELL_WHITESPACE_PATTERN, ' ');

  if (flat.length <= maxChars) return flat;

  const head = flat.slice(0, maxChars - 1);
  // Not between the halves of a surrogate pair: that would leave an unpaired one.
  const lastUnit = head.charCodeAt(head.length - 1);
  const safe = lastUnit >= 0xd800 && lastUnit <= 0xdbff ? head.slice(0, -1) : head;

  return `${safe}${CELL_ELLIPSIS}`;
}
