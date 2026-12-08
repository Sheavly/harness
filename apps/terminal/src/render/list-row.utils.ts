import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { plainTerminalText } from './terminal-text.utils.js';

/**
 * Untrusted text on one line: each line break (with the white space around it) becomes one
 * space, and any other white space, a tab included, one space each, so it is as wide as it looks.
 */
export function squeezeToLine(text: string): string {
  return plainTerminalText(
    text
      .replace(/\s*[\r\n]+\s*/g, ' ')
      .replace(/\s/g, ' ')
      .trim(),
  );
}

/** `text` cut with `…` to at most `columns` columns. */
function cut(params: { text: string; columns: number }): string {
  return truncateToWidth(params.text, params.columns, '…');
}

/**
 * One entry of a list (`/output`, `/errors`, `/changes`) as exactly one row, never wider than
 * `columns`: `lead`, then `body` cut with `…` to what is left, then `tail` (a count or a number
 * the entry is opened with). What does not fit is cut in this order: the body, the lead's
 * padding, the lead, and last the tail; below 4 columns the row is a single `…`. White space in
 * the body is one space. The whole text is behind the entry's number.
 */
export function listRow(params: {
  lead: string;
  body: string;
  tail?: string;
  columns: number;
}): string {
  const { tail = '', columns } = params;
  const body = params.body.replace(/\s/g, ' ');
  const tailWidth = visibleWidth(tail);
  // The padding around the number goes before the number itself does.
  const leads = [params.lead, `${params.lead.trim()}${params.lead.endsWith(' ') ? ' ' : ''}`];

  if (columns < 4) return cut({ text: '…', columns });

  for (const lead of leads) {
    const room = columns - visibleWidth(lead) - tailWidth;

    if (room >= 1) return `${lead}${cut({ text: body, columns: room })}${tail}`;
  }

  const [, compact = ''] = leads;
  const leadRoom = columns - tailWidth;

  if (leadRoom >= 1) return `${cut({ text: compact, columns: leadRoom })}${tail}`;

  return cut({ text: tail, columns });
}
