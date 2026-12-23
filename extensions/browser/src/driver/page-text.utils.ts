import { BEL, C1_CSI, C1_OSC, ESC } from './driver.constants.js';

/** The marks that make text run the other way, which a reader may not see. */
const DIRECTION_CODES = new Set([0x200e, 0x200f, 0x061c]);

function isDirectionControl(code: number): boolean {
  return (
    DIRECTION_CODES.has(code) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** The Unicode tag characters: nothing a person sees, and ASCII a model can read. */
function isTagCharacter(code: number): boolean {
  return code >= 0xe0000 && code <= 0xe007f;
}

/** The index of the last character of a control sequence `ESC [ … final` that starts after `from`. */
function endOfCsi(params: { chars: readonly string[]; from: number }): number {
  const { chars } = params;
  let index = params.from;

  while (index + 1 < chars.length) {
    index += 1;

    const code = chars[index]?.codePointAt(0) ?? 0;

    // Parameters and intermediates come first; a byte from `@` to `~` ends the sequence.
    if (code >= 0x40 && code <= 0x7e) {
      return index;
    }

    if (code < 0x20 || code > 0x3f) {
      return index - 1;
    }
  }

  return index;
}

/** The index of the last character of a string sequence (`ESC ]` …) that ends with BEL or `ESC \`. */
function endOfString(params: { chars: readonly string[]; from: number }): number {
  const { chars } = params;

  for (let index = params.from + 1; index < chars.length; index += 1) {
    const code = chars[index]?.codePointAt(0) ?? 0;

    if (code === BEL) {
      return index;
    }

    if (code === ESC) {
      return chars[index + 1] === '\\' ? index + 1 : index - 1;
    }
  }

  return chars.length - 1;
}

/** The index of the last character of the escape sequence that starts at `start`. */
function endOfEscape(params: { chars: readonly string[]; start: number }): number {
  const { chars, start } = params;
  const first = chars[start]?.codePointAt(0);
  const kind = first === ESC ? chars[start + 1] : undefined;

  if (first === C1_CSI || kind === '[') {
    return endOfCsi({ chars, from: first === C1_CSI ? start : start + 1 });
  }

  if (first === C1_OSC || (kind !== undefined && ']PX^_'.includes(kind))) {
    return endOfString({ chars, from: first === C1_OSC ? start : start + 1 });
  }

  // `ESC` and the one character after it (a two-character sequence), or `ESC` on its own.
  return kind === undefined ? start : start + 1;
}

/** What one character becomes: itself, a line break, a space or nothing. */
function cleanedCharacter(character: string): string {
  const code = character.codePointAt(0) ?? 0;

  if (character === '\n' || character === '\t') {
    return character;
  }

  if (code === 0x2028 || code === 0x2029 || code === 0x85) {
    return '\n';
  }

  if (character === '\r' || isDirectionControl(code) || isTagCharacter(code)) {
    return '';
  }

  return /\p{Cc}/u.test(character) ? ' ' : character;
}

/**
 * The text of a page as a reader may be given it: no terminal escape sequence (colour, cursor,
 * title: `ESC [ … m`, `ESC ] … BEL`), no control character but the line break and the tab, no
 * bidirectional override or isolate (which reorder text so it reads differently from what it is),
 * and no Unicode tag character (which a person never sees and a model reads as text). A page
 * writes all of it as it likes, so none of it is kept.
 */
export function cleanPageText(text: string): string {
  const chars = Array.from(text);
  const kept: string[] = [];

  for (let index = 0; index < chars.length; index += 1) {
    const character = chars[index] ?? '';
    const code = character.codePointAt(0) ?? 0;

    if (code === ESC || code === C1_CSI || code === C1_OSC) {
      index = endOfEscape({ chars, start: index });
    } else {
      kept.push(cleanedCharacter(character));
    }
  }

  return kept.join('');
}

/**
 * The text cut to at most `maxBytes` bytes of UTF-8, never in the middle of a character. A page
 * can be of any size, so the cut is made on the bytes, which are what the limit counts.
 */
export function truncateUtf8(params: { text: string; maxBytes: number }): string {
  const { text, maxBytes } = params;
  const bytes = Buffer.from(text, 'utf8');

  if (bytes.byteLength <= maxBytes) {
    return text;
  }

  // A cut inside a character leaves a replacement character at the end, which is dropped.
  return new TextDecoder('utf-8').decode(bytes.subarray(0, maxBytes)).replace(/\ufffd+$/u, '');
}
