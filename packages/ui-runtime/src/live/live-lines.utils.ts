/** True for the first half of a surrogate pair, which must not end a cut line. */
function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd8_00 && unit <= 0xdb_ff;
}

/**
 * Adds `text` to the line being built, keeping at most `max` characters: what does not fit is
 * dropped and `full` says the line has reached its end (more text for the same line is to be
 * discarded). The cut never leaves half of a surrogate pair.
 */
export function appendBounded(params: { line: string; text: string; max: number }): {
  line: string;
  full: boolean;
} {
  const { line, text, max } = params;
  const room = max - line.length;

  if (text.length <= room) return { line: line + text, full: false };

  const keep = room > 0 && isHighSurrogate(text.charCodeAt(room - 1)) ? room - 1 : room;

  return { line: line + text.slice(0, Math.max(0, keep)), full: true };
}

/** The last `max` bytes of a chunk, or the chunk itself when it is not longer. */
export function lastBytes(params: { chunk: Uint8Array; max: number }): Uint8Array {
  const { chunk, max } = params;

  return chunk.length <= max ? chunk : chunk.subarray(chunk.length - max);
}
