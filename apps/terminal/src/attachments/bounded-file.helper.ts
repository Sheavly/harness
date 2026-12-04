import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { BoundedRead, OpenReadable, ReadableFile } from './attachments.types.js';

/**
 * Opens read-only and never waits: a named pipe with no writer would otherwise hang the open.
 * Windows has no `O_NONBLOCK` (`undefined`, which adds nothing); the check on the handle holds.
 */
const openWithoutWaiting: OpenReadable = (file) =>
  open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));

/** Why a file holding `held` bytes (a number, or "more than" the limit) cannot be attached. */
function sizeReason(params: { held: string; maxBytes: number }): string {
  return `holds ${params.held} bytes; a file must hold 1 to ${String(params.maxBytes)}`;
}

/**
 * Reads at most `maxBytes` of `file`, which must be a regular file (a link to one is followed),
 * from one open handle: the handle is checked (`fstat`) and the same handle is read, so the file
 * cannot be swapped between the two, and no more than `maxBytes` + 1 bytes are ever read or
 * allocated, so a file that grows, or a special file that claims a small size, cannot pass the
 * limit. Refused (not thrown) when it is not a regular file, is empty, or holds more than
 * `maxBytes`. Throws what opening or reading throws; the handle is always closed.
 */
export async function readBoundedFile(params: {
  file: string;
  maxBytes: number;
  /** Opens the file; a test's own to stand in a handle. */
  open?: OpenReadable;
}): Promise<BoundedRead> {
  const { file, maxBytes, open: openReadable = openWithoutWaiting } = params;
  const handle = await openReadable(file);

  try {
    const info = await handle.stat();

    if (!info.isFile()) return { kind: 'refused', reason: 'is not a regular file' };

    if (info.size === 0 || info.size > maxBytes) {
      return { kind: 'refused', reason: sizeReason({ held: String(info.size), maxBytes }) };
    }

    return await readUpToLimit({ handle, maxBytes });
  } finally {
    await handle.close();
  }
}

/** Reads until the end, or until one byte more than `maxBytes` has come, which refuses it. */
async function readUpToLimit(params: {
  handle: Pick<ReadableFile, 'read'>;
  maxBytes: number;
}): Promise<BoundedRead> {
  const { handle, maxBytes } = params;
  const buffer = new Uint8Array(maxBytes + 1);
  let total = 0;

  while (total < buffer.length) {
    // Each read waits for the previous one: the position is where that one stopped.
    const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);

    if (bytesRead === 0) break;
    total += bytesRead;
  }

  if (total > maxBytes) {
    return {
      kind: 'refused',
      reason: sizeReason({ held: `more than ${String(maxBytes)}`, maxBytes }),
    };
  }

  if (total === 0) return { kind: 'refused', reason: sizeReason({ held: '0', maxBytes }) };

  return { kind: 'read', bytes: buffer.slice(0, total) };
}
