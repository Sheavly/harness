import { ELLIPSIS, UNPRINTABLE_CHARACTER, WHITESPACE_RUN } from './conversations.constants.js';

/** A visible stand-in for one control or format character: JSON's escape, else its code unit. */
function visible(character: string): string {
  const escaped = JSON.stringify(character).slice(1, -1);

  if (escaped !== character) return escaped;

  const hex = (character.codePointAt(0) ?? 0).toString(16);

  return hex.length > 4 ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
}

/** One character as drawn: itself, or its visible stand-in when it could steer a terminal. */
function drawn(character: string): string {
  return UNPRINTABLE_CHARACTER.test(character) ? visible(character) : character;
}

/**
 * Untrusted text (a title, a word the user typed) as one line of data: white space runs of any
 * kind (line breaks included) become one space, and every control or format character (ESC, BEL,
 * the bidirectional overrides) is written out as `\u001b`-style text, so none reaches the terminal.
 * With `max`, the line is cut with an ellipsis so it is at most `max` characters long, an escape
 * counted at its written length and never cut through.
 */
export function escapeLine(params: { text: string; max?: number }): string {
  const { text, max } = params;
  const pieces = Array.from(text.replaceAll(WHITESPACE_RUN, ' ').trim(), drawn);
  const whole = pieces.join('');

  if (max === undefined || whole.length <= max) return whole;

  const kept: string[] = [];
  let length = 0;

  for (const piece of pieces) {
    if (length + piece.length > max - ELLIPSIS.length) break;
    kept.push(piece);
    length += piece.length;
  }

  return `${kept.join('')}${ELLIPSIS}`;
}
