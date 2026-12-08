import { visibleWidth } from '@earendil-works/pi-tui';
import type { SafeText } from '../render/terminal-text.types.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import {
  COMBINING_CHARACTER,
  INVISIBLE_CHARACTER,
  MAX_MARKS_PER_BASE,
} from '../links/links.constants.js';
import { CUT_MARK, LONE_SURROGATE_MARK, SPACE_SEPARATOR, TAB_SPACES } from './views.constants.js';

/**
 * Every character that is half of a pair (a lone surrogate) as a visible mark: `plainTerminalText`
 * leaves it, and a terminal may drop it or the text after it.
 */
function withoutLoneSurrogates(text: string): string {
  return text.replace(/\p{Cs}/gu, LONE_SURROGATE_MARK);
}

const INVISIBLE = new RegExp(INVISIBLE_CHARACTER.source, 'gu');
/** A run of more combining characters than a base may carry: the first ones are kept (`$1`). */
const EXCESS_MARKS = new RegExp(
  `((?:${COMBINING_CHARACTER.source}){${MAX_MARKS_PER_BASE}})(?:${COMBINING_CHARACTER.source})+`,
  'gu',
);

/** A code point as `\uXXXX`, or `\u{XXXXX}` past the first plane. */
function codeOf(character: string): string {
  const code = character.codePointAt(0) ?? 0;

  return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, '0')}`;
}

/**
 * Shows every character that draws nothing or looks like another as visible text, then cuts the
 * combining characters past what a base carries to one `…`. It runs before `plainTerminalText`,
 * which leaves the codes it makes alone, so the result is still made by that function. A space
 * separator becomes the ASCII space: it is only blank, and a view may draw blank. The rest
 * (fillers, the Braille blank, private-use and unassigned code points, variation selectors)
 * would pass for padding or for a letter, so they show as a code. The excess marks are cut, not
 * coded: coding each would make a run of them wider than the row.
 */
function withoutLookalikes(text: string): string {
  return text
    .replace(INVISIBLE, (character) => (SPACE_SEPARATOR.test(character) ? ' ' : codeOf(character)))
    .replace(EXCESS_MARKS, `$1${CUT_MARK}`);
}

/**
 * The views' own layer of `terminalBlock`, as a string: lone surrogates, invisible and lookalike
 * characters shown as codes, excess combining characters cut. Not yet safe to draw: a caller that
 * escapes with its own function (the code view's highlighter) runs this first, so the characters
 * it shows are never touched by that function's colour codes.
 */
export function showLookalikes(text: string): string {
  return withoutLookalikes(withoutLoneSurrogates(text));
}

/**
 * Untrusted text as it may be drawn, line breaks and tabs kept: control, escape, bidi, zero-width
 * and lone-surrogate characters are shown as visible codes, and so are the characters that draw
 * as blank or as another character (`withoutLookalikes`). Every string a view draws passes it.
 */
export function terminalBlock(text: string): SafeText {
  return plainTerminalText(showLookalikes(text));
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
