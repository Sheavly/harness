import { visibleWidth } from '@earendil-works/pi-tui';
import type { SafeText } from '../render/terminal-text.types.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { CUT_MARK, LONE_SURROGATE_MARK, TAB_SPACES } from './views.constants.js';

/**
 * Every character that is half of a pair (a lone surrogate) as a visible mark: `plainTerminalText`
 * leaves it, and a terminal may drop it or the text after it.
 */
function withoutLoneSurrogates(text: string): string {
  return text.replace(/\p{Cs}/gu, LONE_SURROGATE_MARK);
}

/**
 * Untrusted text as it may be drawn, line breaks and tabs kept: control, escape, bidi, zero-width
 * and lone-surrogate characters are shown as visible codes. Every string a view draws passes it.
 */
export function terminalBlock(text: string): SafeText {
  return plainTerminalText(withoutLoneSurrogates(text));
}

/** Untrusted text as one row: each run of white space (a line break, a tab) is one space, nothing else changes. */
export function terminalLine(text: string): SafeText {
  return terminalBlock(text.replace(/\s+/g, ' ').trim());
}

/** Untrusted text in rows, each tab turned into spaces so a row is as wide as it looks. */
export function terminalRows(text: string): SafeText[] {
  // Line breaks are normalised first: `plainTerminalText` would show a lone `\r` as a code.
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, ' '.repeat(TAB_SPACES));

  return lines.split('\n').map(terminalBlock);
}

/**
 * One row of `text`, cut with `…` to at most `columns` cells (one cell at the least), a character
 * at a time so a wide one or an emoji is never split. Cut here and not by the library, whose
 * truncation wraps the result in escape codes of its own.
 */
export function cutLine(params: { text: string; columns: number }): SafeText {
  const line = terminalLine(params.text);
  const columns = Math.max(params.columns, 1);

  if (visibleWidth(line) <= columns) return line;

  const room = columns - visibleWidth(CUT_MARK);
  let kept = '';
  let width = 0;

  for (const { segment } of new Intl.Segmenter().segment(line)) {
    width += visibleWidth(segment);

    if (width > room) break;

    kept += segment;
  }

  return terminalBlock(`${kept}${CUT_MARK}`);
}
