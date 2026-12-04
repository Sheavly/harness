import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import type { OpenReadable, ReadableFile } from '../attachments.types.js';
import { readBoundedFile } from '../bounded-file.helper.js';

const folders = useTempFolders({ prefix: 'bounded-file-', names: ['work'] });
const LIMIT = 8;

/** A handle that says it holds `size` bytes and yields `content` in `chunk`-byte reads. */
function fakeHandle(params: {
  size: number;
  content: Uint8Array;
  regular?: boolean;
  chunk?: number;
  asked?: number[];
}): { open: OpenReadable; closed: () => number } {
  const { size, content, regular = true, chunk = 3, asked = [] } = params;
  let closed = 0;
  const handle: ReadableFile = {
    stat: () => Promise.resolve({ size, isFile: () => regular }),
    read: (buffer, offset, length, position) => {
      asked.push(buffer.length);

      const part = content.subarray(position, position + Math.min(length, chunk));

      buffer.set(part, offset);

      return Promise.resolve({ bytesRead: part.length });
    },
    close: () => {
      closed += 1;

      return Promise.resolve();
    },
  };

  return { open: () => Promise.resolve(handle), closed: () => closed };
}

describe('readBoundedFile', () => {
  it('reads a file of exactly the limit', async () => {
    const content = new Uint8Array(LIMIT).fill(7);
    const { open, closed } = fakeHandle({ size: LIMIT, content });

    const read = await readBoundedFile({ file: 'x', maxBytes: LIMIT, open });

    expect(read).toEqual({ kind: 'read', bytes: content });
    expect(closed()).toBe(1);
  });

  it('refuses a file one byte over the limit, by its size', async () => {
    const { open, closed } = fakeHandle({ size: LIMIT + 1, content: new Uint8Array(LIMIT + 1) });

    const read = await readBoundedFile({ file: 'x', maxBytes: LIMIT, open });

    expect(read).toEqual({
      kind: 'refused',
      reason: `holds ${String(LIMIT + 1)} bytes; a file must hold 1 to ${String(LIMIT)}`,
    });
    expect(closed()).toBe(1);
  });

  it('refuses a file that is small when checked and larger when read, never reading it whole', async () => {
    const asked: number[] = [];
    const { open, closed } = fakeHandle({
      size: 2,
      content: new Uint8Array(1_000_000),
      chunk: 4,
      asked,
    });

    const read = await readBoundedFile({ file: 'x', maxBytes: LIMIT, open });

    expect(read).toEqual({
      kind: 'refused',
      reason: `holds more than ${String(LIMIT)} bytes; a file must hold 1 to ${String(LIMIT)}`,
    });
    expect(Math.max(...asked)).toBe(LIMIT + 1);
    expect(closed()).toBe(1);
  });

  it('refuses a file that is empty, or became empty when read', async () => {
    const empty = fakeHandle({ size: 0, content: new Uint8Array(0) });
    const emptied = fakeHandle({ size: 5, content: new Uint8Array(0) });

    const reason = `holds 0 bytes; a file must hold 1 to ${String(LIMIT)}`;

    await expect(
      readBoundedFile({ file: 'x', maxBytes: LIMIT, open: empty.open }),
    ).resolves.toEqual({ kind: 'refused', reason });
    await expect(
      readBoundedFile({ file: 'x', maxBytes: LIMIT, open: emptied.open }),
    ).resolves.toEqual({ kind: 'refused', reason });
    expect([empty.closed(), emptied.closed()]).toEqual([1, 1]);
  });

  it('refuses what is not a regular file without reading it', async () => {
    const asked: number[] = [];
    const { open, closed } = fakeHandle({
      size: 1,
      content: new Uint8Array(1),
      regular: false,
      asked,
    });

    const read = await readBoundedFile({ file: 'x', maxBytes: LIMIT, open });

    expect(read).toEqual({ kind: 'refused', reason: 'is not a regular file' });
    expect(asked).toEqual([]);
    expect(closed()).toBe(1);
  });

  it('closes the handle when the read or the check fails, and throws', async () => {
    let closed = 0;
    const close = () => {
      closed += 1;

      return Promise.resolve();
    };
    const failingRead: OpenReadable = () =>
      Promise.resolve({
        stat: () => Promise.resolve({ size: 3, isFile: () => true }),
        read: () => Promise.reject(new Error('EIO')),
        close,
      });
    const failingStat: OpenReadable = () =>
      Promise.resolve({
        stat: () => Promise.reject(new Error('EIO')),
        read: () => Promise.resolve({ bytesRead: 0 }),
        close,
      });

    await expect(
      readBoundedFile({ file: 'x', maxBytes: LIMIT, open: failingRead }),
    ).rejects.toThrow('EIO');
    await expect(
      readBoundedFile({ file: 'x', maxBytes: LIMIT, open: failingStat }),
    ).rejects.toThrow('EIO');
    expect(closed).toBe(2);
  });
});

describe('readBoundedFile on the file system', () => {
  it('reads a file, and one reached through a link', async () => {
    const real = path.join(folders.work, 'real.txt');

    await writeFile(real, 'hello');
    await symlink(real, path.join(folders.work, 'link.txt'));

    await expect(readBoundedFile({ file: real, maxBytes: LIMIT })).resolves.toEqual({
      kind: 'read',
      bytes: new Uint8Array(Buffer.from('hello')),
    });
    await expect(
      readBoundedFile({ file: path.join(folders.work, 'link.txt'), maxBytes: LIMIT }),
    ).resolves.toMatchObject({ kind: 'read' });
  });

  it('refuses a file over the limit and a directory', async () => {
    const big = path.join(folders.work, 'big.txt');
    const folder = path.join(folders.work, 'folder');

    await writeFile(big, Buffer.alloc(LIMIT + 1));
    await mkdir(folder);

    await expect(readBoundedFile({ file: big, maxBytes: LIMIT })).resolves.toMatchObject({
      kind: 'refused',
    });
    await expect(readBoundedFile({ file: folder, maxBytes: LIMIT })).resolves.toEqual({
      kind: 'refused',
      reason: 'is not a regular file',
    });
  });

  it('refuses a named pipe with no writer at once instead of waiting for one', async () => {
    const pipe = path.join(folders.work, 'pipe');

    await promisify(execFile)('mkfifo', [pipe]);

    await expect(readBoundedFile({ file: pipe, maxBytes: LIMIT })).resolves.toEqual({
      kind: 'refused',
      reason: 'is not a regular file',
    });
  });
});
