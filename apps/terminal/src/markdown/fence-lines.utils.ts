import { CLOSING_FENCE, OPENING_FENCE } from './markdown.constants.js';

/**
 * Reads a line that opens a fence. A backtick fence can't have a backtick in its info text,
 * which is what tells it from a line of inline code that starts with three of them (CommonMark);
 * a tilde fence can.
 */
export function openingFence(
  line: string,
): { marker: string; indent: number; info: string } | undefined {
  const match = OPENING_FENCE.exec(line);

  if (match === null) return undefined;

  const [, indent = '', marker = '', info = ''] = match;

  if (marker.startsWith('`') && info.includes('`')) return undefined;

  return { marker, indent: indent.length, info };
}

/** A closing fence uses the opening one's character, at least as many times, and nothing else. */
export function closesFence(params: { line: string; marker: string }): boolean {
  const { line, marker } = params;
  const closing = CLOSING_FENCE.exec(line)?.[1];

  return (
    closing !== undefined && closing.startsWith(marker[0] ?? '') && closing.length >= marker.length
  );
}
