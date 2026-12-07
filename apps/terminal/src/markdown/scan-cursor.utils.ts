import type { CodeStyle, ScanCursor } from './markdown.types.js';

/** Gives the next `length` characters to `emit` as `style` and moves past them. */
export function advanceCursor(params: {
  cursor: ScanCursor;
  style: CodeStyle;
  length: number;
}): void {
  const { cursor, style, length } = params;
  const end = Math.min(cursor.at + length, cursor.line.length);

  if (end > cursor.at) cursor.emit(style, cursor.line.slice(cursor.at, end));
  cursor.at = end;
}

/** Runs the sticky `pattern` at the cursor (`offset` further on); its text, or `undefined`. */
export function matchAt(params: {
  cursor: ScanCursor;
  pattern: RegExp;
  offset?: number;
}): string | undefined {
  const { cursor, pattern, offset = 0 } = params;

  pattern.lastIndex = cursor.at + offset;

  return pattern.exec(cursor.line)?.[0];
}

/**
 * The length of the string that starts at `at` (its opening quote), closing quote included, or
 * to the end of the line when it has none; a `\` escapes the next character.
 */
export function quotedLength(params: { line: string; at: number }): number {
  const { line, at } = params;
  const quote = line.charAt(at);
  let index = at + 1;

  while (index < line.length && line.charAt(index) !== quote) {
    index += line.charAt(index) === '\\' ? 2 : 1;
  }

  return Math.min(index + 1, line.length) - at;
}
