import * as constants from './text-files.constants.js';
import type { JsonScan, JsonScanner } from './text-files.types.js';

/**
 * A reusable scanner: its nesting stack is allocated once, so scanning a million lines allocates
 * nothing per line. It keeps the bytes it is scanning in the closure, so each step takes only an
 * index and a call allocates nothing. It is not reentrant. Every step returns the index to go on
 * from, or a `JSON_STEP_*` value (all negative) when the scan is over.
 */
export function createJsonScanner(): JsonScanner {
  // Read once, here: a scan of 32 MiB must not look a constant up on the module at every byte.
  const {
    BYTE_CARRIAGE_RETURN,
    BYTE_LINE_FEED,
    BYTE_NUL,
    BYTE_QUOTE,
    BYTE_SPACE,
    BYTE_TAB,
    JSON_BACKSLASH,
    JSON_COLON,
    JSON_COMMA,
    JSON_DOT,
    JSON_ESCAPE_HEX_DIGITS,
    JSON_LEFT_BRACE,
    JSON_LEFT_BRACKET,
    JSON_LITERALS,
    JSON_LOWER_E,
    JSON_MINUS,
    JSON_NINE,
    JSON_PLUS,
    JSON_RIGHT_BRACE,
    JSON_RIGHT_BRACKET,
    JSON_SIMPLE_ESCAPES,
    JSON_STEP_DONE,
    JSON_STEP_INVALID,
    JSON_STEP_TOO_DEEP,
    JSON_UNICODE_ESCAPE,
    JSON_UPPER_E,
    JSON_ZERO,
    MAX_JSON_DEPTH,
  } = constants;
  // The closing byte each open container waits for.
  const closers = new Uint8Array(MAX_JSON_DEPTH + 1);
  let bytes: Uint8Array = new Uint8Array(0);
  let end = 0;
  let depth = 0;
  let entries = 0;
  let firstByte = BYTE_NUL;

  const byteAt = (index: number): number => bytes[index] ?? BYTE_NUL;

  const isDigit = (byte: number): boolean => byte >= JSON_ZERO && byte <= JSON_NINE;

  const isHexDigit = (byte: number): boolean =>
    isDigit(byte) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);

  const isWhitespace = (byte: number): boolean =>
    byte === BYTE_SPACE ||
    byte === BYTE_TAB ||
    byte === BYTE_LINE_FEED ||
    byte === BYTE_CARRIAGE_RETURN;

  /** The first index from `from` that is not whitespace as JSON defines it (space, tab, CR, LF). */
  function skipWhitespace(from: number): number {
    let index = from;

    while (index < end && isWhitespace(byteAt(index))) index += 1;

    return index;
  }

  function skipDigits(from: number): number {
    let index = from;

    while (index < end && isDigit(byteAt(index))) index += 1;

    return index;
  }

  /** The index after the escape that starts at the backslash at `index`. */
  function endOfEscape(index: number): number {
    const code = byteAt(index + 1);

    if (JSON_SIMPLE_ESCAPES.includes(code)) return index + 2;

    if (code !== JSON_UNICODE_ESCAPE || index + 1 + JSON_ESCAPE_HEX_DIGITS >= end) {
      return JSON_STEP_INVALID;
    }

    // A lone surrogate escape is valid JSON: the text is kept as it is, never turned into a value.
    for (let digit = 2; digit < 2 + JSON_ESCAPE_HEX_DIGITS; digit += 1) {
      if (!isHexDigit(byteAt(index + digit))) return JSON_STEP_INVALID;
    }

    return index + 2 + JSON_ESCAPE_HEX_DIGITS;
  }

  /** The index after the string whose opening quote is at `from` (a raw control byte, a bad escape or no end is invalid). */
  function endOfString(from: number): number {
    let index = from + 1;

    while (index < end) {
      const byte = byteAt(index);

      if (byte === BYTE_QUOTE) return index + 1;

      if (byte < BYTE_SPACE) return JSON_STEP_INVALID;

      if (byte === JSON_BACKSLASH) {
        index = endOfEscape(index);

        if (index === JSON_STEP_INVALID) return JSON_STEP_INVALID;
      } else {
        index += 1;
      }
    }

    return JSON_STEP_INVALID;
  }

  /** The index after the number at `from`, by JSON's grammar: no leading zero, no bare `.`, no `+`. */
  function endOfNumber(from: number): number {
    let index = byteAt(from) === JSON_MINUS ? from + 1 : from;
    const first = byteAt(index);

    if (first === JSON_ZERO) index += 1;
    else if (isDigit(first)) index = skipDigits(index);
    else return JSON_STEP_INVALID;

    if (byteAt(index) === JSON_DOT) {
      const fraction = skipDigits(index + 1);

      if (fraction === index + 1) return JSON_STEP_INVALID;

      index = fraction;
    }

    const exponent = byteAt(index);

    if (exponent !== JSON_LOWER_E && exponent !== JSON_UPPER_E) return index;

    const sign = byteAt(index + 1);
    const digits = sign === JSON_PLUS || sign === JSON_MINUS ? index + 2 : index + 1;
    const stop = skipDigits(digits);

    return stop === digits ? JSON_STEP_INVALID : stop;
  }

  /** The index after `true`, `false` or `null` at `from`. */
  function endOfLiteral(from: number): number {
    const word = JSON_LITERALS[byteAt(from)];

    if (word === undefined || from + word.length > end) return JSON_STEP_INVALID;

    for (let offset = 1; offset < word.length; offset += 1) {
      if (byteAt(from + offset) !== word.charCodeAt(offset)) return JSON_STEP_INVALID;
    }

    return from + word.length;
  }

  /** The index after the string, number or literal at `from`. */
  function endOfScalar(from: number): number {
    const byte = byteAt(from);

    if (byte === BYTE_QUOTE) return endOfString(from);

    // A number is by far the commonest scalar, so it is tried before the literals.
    return byte === JSON_MINUS || isDigit(byte) ? endOfNumber(from) : endOfLiteral(from);
  }

  /** The index where a key and its colon end and the value starts. */
  function afterKey(from: number): number {
    if (byteAt(from) !== BYTE_QUOTE) return JSON_STEP_INVALID;

    const quoted = endOfString(from);

    if (quoted === JSON_STEP_INVALID) return JSON_STEP_INVALID;

    const colon = skipWhitespace(quoted);

    if (colon >= end || byteAt(colon) !== JSON_COLON) return JSON_STEP_INVALID;

    return skipWhitespace(colon + 1);
  }

  /** After a value: the index of the next value to read, or `JSON_STEP_DONE` at the end of the document. */
  function afterValue(from: number): number {
    let index = from;

    while (depth > 0) {
      index = skipWhitespace(index);

      const byte = index < end ? byteAt(index) : BYTE_NUL;

      if (byte === JSON_COMMA) {
        if (depth === 1) entries += 1;

        const next = skipWhitespace(index + 1);

        return closers[depth] === JSON_RIGHT_BRACE ? afterKey(next) : next;
      }

      if (byte !== closers[depth]) return JSON_STEP_INVALID;

      depth -= 1;
      index += 1;
    }

    return skipWhitespace(index) === end ? JSON_STEP_DONE : JSON_STEP_INVALID;
  }

  /** Reads the value at `from`: a scalar is read whole, a container is opened. */
  function readValue(from: number): number {
    const byte = byteAt(from);

    if (byte !== JSON_LEFT_BRACKET && byte !== JSON_LEFT_BRACE) {
      const after = endOfScalar(from);

      return after === JSON_STEP_INVALID ? JSON_STEP_INVALID : afterValue(after);
    }

    if (depth >= MAX_JSON_DEPTH) return JSON_STEP_TOO_DEEP;

    depth += 1;
    closers[depth] = byte === JSON_LEFT_BRACE ? JSON_RIGHT_BRACE : JSON_RIGHT_BRACKET;

    const first = skipWhitespace(from + 1);

    if (first < end && byteAt(first) === closers[depth]) {
      depth -= 1;

      return afterValue(first + 1);
    }

    if (depth === 1) entries = 1;

    return byte === JSON_LEFT_BRACE ? afterKey(first) : first;
  }

  function verdict(step: number): JsonScan {
    if (step === JSON_STEP_DONE) return 'valid';

    return step === JSON_STEP_TOO_DEEP ? 'too_deep' : 'invalid';
  }

  return {
    scan(params) {
      ({ bytes, end } = params);
      depth = 0;
      entries = 0;

      let next = skipWhitespace(params.start);

      firstByte = next < end ? byteAt(next) : BYTE_NUL;

      while (next >= 0) next = readValue(next);

      return verdict(next);
    },
    entries: () => entries,
    firstByte: () => firstByte,
  };
}
