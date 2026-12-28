import {
  ESCAPE_CLOSE,
  ESCAPE_OPEN,
  HIDDEN_CHARACTERS,
  LINE_KEPT,
  MULTILINE_KEPT,
} from './presenters.constants.js';
import type { ShownText } from './presenters.types.js';

/** `char` as it is drawn: itself, or its code point between the escape marks. */
function drawn(params: { char: string; kept: readonly string[] }): string {
  const { char, kept } = params;

  if (kept.includes(char) || !HIDDEN_CHARACTERS.test(char)) return char;

  const hex = (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');

  return `${ESCAPE_OPEN}U+${hex}${ESCAPE_CLOSE}`;
}

/**
 * Untrusted text as it may be drawn, at most `maxChars` UTF-16 units. Nothing is removed: a
 * character that could hide something (control, bidi, zero-width, tag, a space that is not
 * U+0020, a lone surrogate) is shown as `⟦U+XXXX⟧`, and the escape marks themselves are escaped, so
 * what is drawn tells one text from another and a model cannot write a marker of its own. A cut
 * is reported (`cut`, with the `whole` length), never silent, and never lands inside an escape.
 * `multiline` keeps line breaks and tabs; otherwise they are escaped too. Never throws.
 */
export function shownText(params: {
  text: string;
  maxChars: number;
  multiline: boolean;
}): ShownText {
  const { text, maxChars, multiline } = params;
  const kept = multiline ? MULTILINE_KEPT : LINE_KEPT;
  let shown = '';
  let escaped = 0;

  for (const char of text) {
    const piece = drawn({ char, kept });

    if (shown.length + piece.length > maxChars) {
      return { text: shown, whole: text.length, cut: true, escaped };
    }

    shown += piece;

    if (piece !== char) escaped += 1;
  }

  return { text: shown, whole: text.length, cut: false, escaped };
}

/** One line of untrusted text (a title, a status, a concern): see `shownText`. */
export function shownLine(params: { text: string; maxChars: number }): ShownText {
  return shownText({ ...params, multiline: false });
}

/**
 * The first `maxChars` UTF-16 units of text that is read as markdown, which the host's rule
 * cleans itself: a cut is reported and a cut pair becomes U+FFFD, never a lone surrogate.
 */
export function headOf(params: { text: string; maxChars: number }): ShownText {
  const { text, maxChars } = params;

  return {
    text: text.slice(0, maxChars).toWellFormed(),
    whole: text.length,
    cut: text.length > maxChars,
    escaped: 0,
  };
}

/** One line of untrusted text as a title: escaped, and ending in `…` when it was cut. */
export function shownTitle(params: { text: string; maxChars: number }): string {
  const shown = shownLine(params);

  return shown.cut ? `${shown.text}…` : shown.text;
}

/** What a cut or an escape of `shown` must say next to it, or nothing when it was shown as it is. */
export function shownNotes(params: { shown: ShownText; what: string }): string[] {
  const { shown, what } = params;
  const cut = shown.cut
    ? [
        `The ${what} is cut: ${String(shown.text.length)} of ${String(shown.whole)} characters are shown.`,
      ]
    : [];
  const hidden =
    shown.escaped > 0
      ? [
          `${String(shown.escaped)} special character${shown.escaped === 1 ? '' : 's'} in the ${what} ${shown.escaped === 1 ? 'is' : 'are'} shown as ⟦U+code⟧.`,
        ]
      : [];

  return [...cut, ...hidden];
}
