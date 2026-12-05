import { parseEscape } from './sgr-escape.utils.js';
import { applySgrParams, isSameSgrStyle } from './sgr-style.utils.js';
import { isHighSurrogate, isLowSurrogate } from './sgr-surrogate.utils.js';
import {
  CARRIAGE_RETURN_CODE as CARRIAGE_RETURN,
  ESC_CODE,
  PLAIN_SGR_STYLE,
  REMOVED_CODE_POINT_PATTERN,
  REPLACEMENT_CHARACTER,
  TAB_CODE as TAB,
} from './sgr.constants.js';
import type { SgrMode, SgrSegment, SgrStyle } from './sgr.types.js';

/** The text without the `\r` characters at its very end (CRLF line endings). */
function withoutTrailingCarriageReturns(text: string): string {
  let end = text.length;

  while (end > 0 && text.charCodeAt(end - 1) === CARRIAGE_RETURN) end -= 1;

  return end === text.length ? text : text.slice(0, end);
}

/** C0 controls but TAB, DEL and the C1 controls. */
function isRemovedControl(code: number): boolean {
  if (code < 0x20) return code !== TAB;

  return code >= 0x7f && code <= 0x9f;
}

/** The UTF-16 units of the character at `index`: 2 for a surrogate pair, else 1. */
function characterLength(params: { line: string; index: number }): number {
  const { line, index } = params;
  const isPair =
    isHighSurrogate(line.charCodeAt(index)) && isLowSurrogate(line.charCodeAt(index + 1));

  return isPair ? 2 : 1;
}

/**
 * What the character at `index` adds to the visible text: nothing for a control or a removed
 * code point, U+FFFD for a lone surrogate, else the character itself.
 */
function visibleCharacter(params: { line: string; index: number; length: number }): string {
  const { line, index, length } = params;
  const code = line.charCodeAt(index);

  if (code < 0xa0) return isRemovedControl(code) ? '' : (line[index] ?? '');

  if (length === 1 && isHighSurrogate(code)) return REPLACEMENT_CHARACTER;

  if (length === 1 && isLowSurrogate(code)) return REPLACEMENT_CHARACTER;

  const character = line.slice(index, index + length);

  return REMOVED_CODE_POINT_PATTERN.test(character) ? '' : character;
}

/** Moves the pending text into a segment of `style`; mutates `segments` and empties `pending`. */
function flushPendingText(params: {
  segments: SgrSegment[];
  pending: string[];
  style: SgrStyle;
}): void {
  const { segments, pending, style } = params;

  if (pending.length === 0) return;

  segments.push({ text: pending.join(''), style });
  pending.length = 0;
}

/**
 * Cleans one line in a single forward pass: escapes and controls go, a `\r` drops the text before
 * it, and SGR sequences (in `sgr` mode) split the visible text into styled segments. Style
 * persists across `\r`. Never throws; time is linear in the line length.
 */
export function scanLine(params: { text: string; mode: SgrMode }): SgrSegment[] {
  const { mode } = params;
  const line = withoutTrailingCarriageReturns(params.text);
  const segments: SgrSegment[] = [];
  const pending: string[] = [];
  let style: SgrStyle = PLAIN_SGR_STYLE;
  let index = 0;

  while (index < line.length) {
    const code = line.charCodeAt(index);

    if (code === ESC_CODE) {
      const escape = parseEscape({ line, start: index });
      const next =
        escape.params !== null && mode === 'sgr'
          ? applySgrParams({ style, text: escape.params })
          : style;

      index = escape.next;

      if (!isSameSgrStyle({ a: style, b: next })) {
        flushPendingText({ segments, pending, style });
        style = next;
      }
    } else if (code === CARRIAGE_RETURN) {
      // A progress bar rewrites its line: only what follows the last `\r` is visible.
      segments.length = 0;
      pending.length = 0;
      index += 1;
    } else {
      const length = characterLength({ line, index });
      const visible = visibleCharacter({ line, index, length });

      if (visible !== '') pending.push(visible);

      index += length;
    }
  }

  flushPendingText({ segments, pending, style });

  return segments;
}
