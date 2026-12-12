import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { LINE_WINDOW_BYTES } from './format-census.constants.js';

/** The size of `file` in bytes, or none when it is not there; any other failure is not ours to hide. */
async function sizeOrNothing(file: string): Promise<number | undefined> {
  try {
    return (await stat(file)).size;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return undefined;
    throw caughtError;
  }
}

/** The `length` bytes of `file` from `start` as text; a stream of just that range, so no more is read. */
async function readRange(params: { file: string; start: number; length: number }): Promise<string> {
  const { file, start, length } = params;

  if (length === 0) return '';

  const chunks: Buffer[] = [];

  for await (const chunk of createReadStream(file, { start, end: start + length - 1 })) {
    if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

/** The first or the last `LINE_WINDOW_BYTES` of `file` as text, and whether that is the whole file; none for a file that is not there. */
async function readWindow(params: {
  file: string;
  from: 'start' | 'end';
}): Promise<{ text: string; whole: boolean } | undefined> {
  const { file, from } = params;
  const size = await sizeOrNothing(file);

  if (size === undefined) return undefined;

  const length = Math.min(size, LINE_WINDOW_BYTES);
  const start = from === 'start' ? 0 : size - length;

  return { text: await readRange({ file, start, length }), whole: length === size };
}

/**
 * The first line of `file` when it is complete (ends with a newline) and fits the window, as text;
 * `undefined` for a file that is not there, is empty, has no complete first line (a torn write), or
 * whose first line is longer than the window. Reads the first bytes and nothing else, whatever the
 * file's size. A plain read: the census looks at where a log starts and never reads it as entries.
 */
export async function completeFirstLine(file: string): Promise<string | undefined> {
  const window = await readWindow({ file, from: 'start' });
  const end = window?.text.indexOf('\n') ?? -1;

  return window && end >= 0 ? window.text.slice(0, end) : undefined;
}

/**
 * The last complete line of `file` (the one before its final newline; a last line with no newline is
 * a torn write and is not one), as text; `undefined` when there is none or it does not fit in the
 * window. Reads the last bytes and nothing else.
 */
export async function lastCompleteLine(file: string): Promise<string | undefined> {
  const window = await readWindow({ file, from: 'end' });

  if (!window) return undefined;

  const closed = window.text.slice(0, window.text.lastIndexOf('\n') + 1);
  const lines = closed.split('\n');

  // The text ends with a newline, so the last element is empty; the one before it is the line.
  const line = lines.at(-2);

  if (line === undefined) return undefined;

  // A window that starts inside the file begins in the middle of a line: that one is not whole.
  if (!window.whole && lines.length < 3) return undefined;

  return line;
}
