/**
 * Characters that draw nothing or look like something they are not: a space separator other than
 * the ASCII space, the Hangul fillers, the Braille blank, the combining grapheme joiner, the
 * Khmer inherent vowels, every variation selector but the two that pick emoji or text
 * presentation (`U+FE0E`, `U+FE0F`), and every private-use or unassigned code point. A view shows
 * each as text, and a link whose URL holds one is not opened. The one definition of the class.
 */
export const INVISIBLE_CHARACTER =
  /(?! )\p{Zs}|\p{Co}|\p{Cn}|\u034F|\u115F|\u1160|\u17B4|\u17B5|\u2800|\u3164|\uFFA0|(?!\uFE0E|\uFE0F)\p{Variation_Selector}/u;

/**
 * What a URL may not hold besides `INVISIBLE_CHARACTER`: half of a surrogate pair, which a
 * terminal may drop with the text after it, and the object replacement character `U+FFFC`.
 */
export const BROKEN_URL_CHARACTER = /\p{Cs}|\uFFFC/u;

/**
 * What combines with the character before it: a combining mark of any kind, a Hangul vowel or
 * final jamo, an emoji skin tone. Any number of them is one cell wide in a terminal and as tall
 * as the text it is drawn over, so a view keeps `MAX_MARKS_PER_BASE` of them.
 */
export const COMBINING_CHARACTER = /\p{M}|\p{Emoji_Modifier}|[\u1161-\u11FF\uD7B0-\uD7FF]/u;

/** Most characters of one string a view draws; more is cut with `…` before any work on it (the protocol's inline text limit), and a URL longer than it is no link, as its shown destination would be cut. */
export const MAX_DRAWN_CHARS = 4000;

/** Most combining characters a view draws after one base character (two: `é` with an accent and a tone mark). */
export const MAX_MARKS_PER_BASE = 2;
