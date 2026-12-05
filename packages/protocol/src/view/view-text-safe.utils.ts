import { sgrToRuns } from './sgr.utils.js';
import { NEWLINE_PATTERN } from './view-text.constants.js';

/**
 * One line of author text through the escape rule of `sgrToRuns` in strip mode: no escape
 * sequence, control, bidi or invisible character survives, and a line of more than 4,000 UTF-16
 * units is cut with a `…`. The text must hold no `\n`: callers split first.
 */
function safeLine(text: string): string {
  return sgrToRuns({ text, mode: 'strip' })
    .map((run) => run.text)
    .join('');
}

/**
 * Author text that may span lines, made safe line by line: the line structure is kept, every
 * line goes through `safeLine`. Everything `viewText` prints that an author wrote goes through
 * this or `safeLabel`; nothing is printed raw.
 */
export function safeText(text: string): string {
  return text.split('\n').map(safeLine).join('\n');
}

/** Author text that must stay on ONE line (a label, a title, a cell): newlines become spaces. */
export function safeLabel(text: string): string {
  return safeLine(text.replace(NEWLINE_PATTERN, ' '));
}
