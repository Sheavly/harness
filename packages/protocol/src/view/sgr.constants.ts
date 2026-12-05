/** Maximum UTF-16 units of the visible text of one line; a longer one is cut with an ellipsis. */
export const MAX_SGR_LINE_CHARS = 4000;

/** Ends a line cut at `MAX_SGR_LINE_CHARS`; it counts toward the limit. */
export const ELLIPSIS = '…';

/** Code units that start and end escape sequences. */
export const ESC_CODE = 0x1b;
export const BEL_CODE = 0x07;
export const BACKSLASH_CODE = 0x5c;
export const CARRIAGE_RETURN_CODE = 13;
export const TAB_CODE = 9;

/** A parameter with more digits than this is unknown, never parsed into a huge number. */
export const MAX_SGR_PARAM_DIGITS = 5;

/** The style of text before any SGR sequence, and after a reset. */
export const PLAIN_SGR_STYLE = { tone: null, strong: false, em: false } as const;

/** SGR parameters that start a colour with arguments of their own (foreground, background, underline). */
export const SGR_EXTENDED_COLOUR_CODES = [38, 48, 58] as const;

/** The tone an SGR parameter sets, by the parameter's decimal text. Every other parameter sets none. */
export const SGR_TONE_BY_CODE = {
  '2': 'muted',
  '90': 'muted',
  '31': 'danger',
  '91': 'danger',
  '32': 'success',
  '92': 'success',
  '33': 'warning',
  '93': 'warning',
  '34': 'info',
  '94': 'info',
  '36': 'info',
  '96': 'info',
  '35': 'accent',
  '95': 'accent',
} as const;

/**
 * The one code point removed from visible text, besides the controls: every code point of general
 * category Cf (format: bidi controls, zero-width, soft hyphen, invisible operators, tag characters,
 * interlinear annotation) EXCEPT U+200C and U+200D (zero-width non-joiner and joiner, which emoji
 * and scripts need), plus U+2028 and U+2029 (line and paragraph separators), U+034F (combining
 * grapheme joiner), the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0, and the variation
 * selectors supplement U+E0100-U+E01EF. U+FE0F (emoji presentation) and the other variation
 * selectors U+FE00-U+FE0E stay.
 */
export const REMOVED_CODE_POINT_PATTERN =
  /[[\p{Cf}--[\u200c\u200d]]\u2028\u2029\u115f\u1160\u3164\uffa0]|\u034f|[\u{e0100}-\u{e01ef}]/v;

/** What a lone surrogate (half of a pair) becomes. */
export const REPLACEMENT_CHARACTER = '\ufffd';
