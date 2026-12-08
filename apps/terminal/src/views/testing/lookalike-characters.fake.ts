/**
 * The oracle for what the views' escaping must leave out of a frame: characters that draw blank
 * or look like another, and a run of combining marks that is taller than its base. It is written
 * by ranges and Unicode properties of its own, not from the views' definition, so a mistake in
 * one is found by the other. `strayControls` (`markdown/testing/terminal-escapes.fake.ts`) holds
 * the controls and bidi characters and stays as it is: the chat's tests use it.
 */

/** Characters that draw nothing at all, whatever their Unicode category says. */
const BLANK_DRAWING = new Set([0x034f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x2800, 0x3164, 0xffa0]);

/** Variation selectors the views do not keep: `U+FE0E` and `U+FE0F` choose text or emoji and are kept. */
const SELECTOR_RANGES: readonly (readonly [number, number])[] = [
  [0x180b, 0x180d],
  [0x180f, 0x180f],
  [0xfe00, 0xfe0d],
  [0xe0100, 0xe01ef],
];

/** What combines without being a mark (`\p{M}`): Hangul vowels and finals (two blocks) and the five emoji skin tones. */
const COMBINING_RANGES: readonly (readonly [number, number])[] = [
  [0x1161, 0x11ff],
  [0xd7b0, 0xd7ff],
  [0x1f3fb, 0x1f3ff],
];

/** Most combining marks one base character may carry in a drawn frame. */
const MOST_MARKS = 2;

const ESC = '\u001b';
const BEL = '\u0007';
const OSC8 = `${ESC}]8;`;

/** The marker for a run of combining marks longer than `MOST_MARKS`. */
const TALL_MARKS = 'marks>2';

function hex(code: number): string {
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Whether `code` combines with the character before it: a mark, a Hangul vowel or final, a skin tone. */
function isCombining(code: number): boolean {
  return (
    /\p{M}/u.test(String.fromCodePoint(code)) ||
    COMBINING_RANGES.some(([from, to]) => code >= from && code <= to)
  );
}

/** Whether `code` is a character a frame must not hold, apart from the control and bidi ones. */
function isLookalike(code: number): boolean {
  const character = String.fromCodePoint(code);

  if (BLANK_DRAWING.has(code)) return true;

  if (SELECTOR_RANGES.some(([from, to]) => code >= from && code <= to)) return true;

  if (code !== 0x20 && /\p{Zs}/u.test(character)) return true;

  return /[\p{Co}\p{Cn}\p{Cf}\p{Zl}\p{Zp}]/u.test(character);
}

/**
 * What of `text` a frame must not hold: each blank-drawing or lookalike character as `U+XXXX`
 * (private-use, unassigned, format, line and paragraph separators, space separators but the ASCII
 * space, the fillers, the Braille blank, the joiner, the variation selectors) and `TALL_MARKS`
 * once for each run of more combining marks than a base carries. Each is listed once.
 */
export function strayLookalikes(text: string): string[] {
  const found = new Set<string>();
  let marks = 0;

  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;

    marks = isCombining(code) ? marks + 1 : 0;

    if (marks > MOST_MARKS) found.add(TALL_MARKS);

    if (isLookalike(code)) found.add(hex(code));
  }

  return [...found];
}

/** The URL of each OSC 8 link in a raw frame, which the reader never sees as text. */
export function linkedUrls(raw: string): string[] {
  return raw
    .split(OSC8)
    .slice(1)
    .flatMap((piece) => {
      const afterParameters = piece.slice(piece.indexOf(';') + 1);
      const ends = [afterParameters.indexOf(ESC), afterParameters.indexOf(BEL)].filter(
        (at) => at >= 0,
      );
      const url = afterParameters.slice(0, ends.length > 0 ? Math.min(...ends) : undefined);

      return url === '' ? [] : [url];
    });
}

/**
 * One hostile string for each character class the escaping covers, each between ordinary
 * letters so a view that drops the character still leaves text to find.
 */
export const LOOKALIKE_PAYLOADS: Readonly<Record<string, string>> = {
  'Hangul fillers': 'a\u3164b\u115Fc\u1160d\uFFA0e',
  'the Braille blank': 'a\u2800b',
  'the grapheme joiner': 'a\u034Fb',
  'the Khmer inherent vowels': 'a\u17B4b\u17B5c',
  'space separators': 'a\u00A0b\u1680c\u2000d\u200Ae\u202Ff\u205Fg\u3000h',
  'private-use code points': 'a\uE000b\u{F0000}c\u{10FFFD}d',
  'unassigned code points': 'a\u0378b\u{50000}c\uFFFFd',
  'variation selectors': 'a\uFE00b\uFE0Dc\u180Bd\u{E0100}e\u{E01EF}f',
  'tag characters': 'a\u{E0041}b\u{E007F}c',
  'a joiner and line separators': 'a\u200Db\u2028c\u2029d',
  'a run of combining marks': `a${'\u0301'.repeat(300)}b`,
  'a run of marks after a space': ` ${'\u0301'.repeat(300)}`,
  'a run of skin tones after an emoji': `a👍${'\u{1F3FD}'.repeat(300)}b`,
  'a run of Hangul vowels after a consonant': `a\u1100${'\u1161'.repeat(300)}b`,
};
