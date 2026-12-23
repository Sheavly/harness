import { ESCAPE_CHARACTER, ESCAPE_KEY_CODE, FORBIDDEN_TEXT_CONTROL } from './media.constants.js';
import type { EscapeCandidate } from './media.types.js';

/** The names a key or a code spells Escape with, once folded (`Esc` is the legacy one). */
const ESCAPE_NAMES = new Set(['escape', 'esc']);

/**
 * What a terminal reads as Escape (0x1B) when Control is held: `Ctrl+[`, and `Ctrl+3`, which
 * sends the same byte. The codes are the physical keys of the same two, for a layout whose `key`
 * says something else.
 */
const CTRL_ESCAPE_KEYS = new Set<unknown>(['[', '3']);
const CTRL_ESCAPE_CODES = new Set<unknown>(['BracketLeft', 'Digit3']);

/**
 * A key name folded so that no spelling hides the word: compatibility forms (full-width letters),
 * every control, format and space character removed, and lower case. The Escape CHARACTER is not
 * folded away: it is judged first, on the raw text.
 */
function foldedName(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Z}\s]/gu, '')
    .toLowerCase();
}

function spellsEscape(value: unknown): boolean {
  if (typeof value !== 'string') return false;

  return value.includes(ESCAPE_CHARACTER) || ESCAPE_NAMES.has(foldedName(value));
}

function isEscapeCode(value: unknown): boolean {
  if (typeof value === 'number') return value === ESCAPE_KEY_CODE;

  return typeof value === 'string' && value.trim() === String(ESCAPE_KEY_CODE);
}

/**
 * Whether a key event is Escape in any spelling this protocol knows: the `key` or the `code`
 * (`Escape`, the legacy `Esc`, any case, with stray spaces, controls or full-width letters, or
 * the control character itself), the legacy key code 27, and Control with `[` or `3`, which a
 * terminal reads as Escape. Modifiers do not matter and neither does the phase: Escape with Shift is
 * still Escape, and so is its key-up. The one definition: the schema of a batch refuses these
 * and the runtime drops them before any batch is built, so what the runtime lets through and what
 * an extension accepts cannot differ.
 */
export function isEscapeKey(candidate: EscapeCandidate): boolean {
  const { key, code, legacyCode, ctrl } = candidate;

  if (spellsEscape(key) || spellsEscape(code) || isEscapeCode(legacyCode)) return true;

  return ctrl === true && (CTRL_ESCAPE_KEYS.has(key) || CTRL_ESCAPE_CODES.has(code));
}

/**
 * Whether `text` holds a control character other than a tab or a line feed: the C0 controls, DEL
 * and the C1 controls U+0080 to U+009F (which include the single-byte CSI, U+009B, and OSC,
 * U+009D, that a terminal reads as the start of an escape sequence). A carriage return is one
 * too: a UI normalises CRLF in a paste to LF before it sends.
 */
export function textHoldsControl(text: unknown): boolean {
  return typeof text === 'string' && FORBIDDEN_TEXT_CONTROL.test(text);
}

/**
 * Whether typed or pasted text holds the Escape control character. A `text` input is characters,
 * so the word "escape" is fine; the character is not, wherever it stands in the text.
 */
export function textHoldsEscape(text: unknown): boolean {
  return typeof text === 'string' && text.includes(ESCAPE_CHARACTER);
}
