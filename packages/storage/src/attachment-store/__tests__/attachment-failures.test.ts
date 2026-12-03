import type * as FsPromises from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { failureOf } from '@sheavly/testing/store/attachment-contract.fake';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileAttachmentStore } from '../attachment-store.service.js';

const failing = vi.hoisted(() => {
  /** For each failing write: whether its temp file existed when the write failed. */
  const tempExisted: boolean[] = [];

  return {
    writeBytes: false,
    writeRecord: false,
    removal: false,
    /** Thrown by the next opens for reading: what a bug or a system failure there would throw. */
    readError: undefined as Error | undefined,
    /** The system code a flush of the folder fails with. */
    folderSyncCode: undefined as string | undefined,
    /** Called once by the next write to open its temp file; the write waits for what it returns. */
    hold: undefined as (() => Promise<void>) | undefined,
    tempExisted,
  };
});

// The helper's file calls are the only seam, so the mock tells them apart by what they open,
// using the store's own names: a write opens a temp file with `wx`, a flush opens the folder (no
// extension), and a read opens a `.bin` or `.json` with numeric flags.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  const nodePath = await import('node:path');
  const names = await import('../attachment-store.constants.js');

  return {
    ...actual,
    rm: (...args: Parameters<typeof actual.rm>) =>
      failing.removal ? Promise.reject(new Error('EBUSY: file is locked')) : actual.rm(...args),
    open: async (...args: Parameters<typeof actual.open>) => {
      const target = String(args[0]);
      const writing = args[1] === 'wx';
      const folderFlush = !writing && nodePath.extname(target) === '';

      if (folderFlush && failing.folderSyncCode) {
        throw Object.assign(new Error('the folder cannot be flushed'), {
          code: failing.folderSyncCode,
          syscall: 'fsync',
        });
      }

      if (!writing && !folderFlush && failing.readError) throw failing.readError;

      if (writing && failing.hold) await failing.hold();

      const handle = await actual.open(...args);
      const record = target.includes(`${names.ATTACHMENT_RECORD_EXTENSION}.`);

      if (writing && (record ? failing.writeRecord : failing.writeBytes)) {
        handle.writeFile = async () => {
          failing.tempExisted.push((await actual.stat(target)).isFile());
          throw new Error('ENOSPC: no space left on device');
        };
      }

      return handle;
    },
  };
});

const posix = process.platform !== 'win32';
const temp = useTempFolder('file-attachments-failures-');
const folder = () => path.join(temp.path(), 'attachments');
const FILE = { bytes: Uint8Array.of(1, 2, 3), mediaType: 'text/plain' };

/** An error as Node makes it: a message, a code and, for a system call, the call. */
const codedError = (params: { code: string; syscall?: string }) =>
  Object.assign(new Error(`${params.code}: a failure`), params);

/** Holds the next write at its first file open until `release` is called; `reached` says it got there. */
function holdNextWrite(): { reached: Promise<undefined>; release: () => void } {
  const held = Promise.withResolvers<undefined>();
  const reached = Promise.withResolvers<undefined>();

  failing.hold = () => {
    failing.hold = undefined;
    reached.resolve(undefined);

    return held.promise;
  };

  return { reached: reached.promise, release: () => held.resolve(undefined) };
}

/** Puts `FILE` while `flag` makes a write fail; the flag is off again when this settles. */
async function failedPut(params: {
  attachments: FileAttachmentStore;
  flags: ('writeBytes' | 'writeRecord' | 'removal')[];
}) {
  const { attachments, flags } = params;

  failing.tempExisted = [];

  for (const flag of flags) failing[flag] = true;

  return failureOf(attachments.put(FILE)).finally(() => {
    for (const flag of flags) failing[flag] = false;
  });
}

describe('FileAttachmentStore when a write fails', () => {
  it.each([
    ['bytes', 'writeBytes' as const],
    ['record', 'writeRecord' as const],
  ])(
    'leaves no temp file, no bytes and no record when the %s cannot be written',
    async (_what, flag) => {
      const attachments = new FileAttachmentStore({ folder: folder(), limits: { maxFiles: 1 } });
      const failure = await failedPut({ attachments, flags: [flag] });

      expect(failure.reason).toBe('unavailable');
      expect(failure.message).not.toContain(temp.path());
      expect(String(failure.cause)).toContain('ENOSPC');
      // The temp file was there when the write failed, so its absence now is the cleanup's doing.
      expect(failing.tempExisted).toEqual([true]);
      expect(await readdir(folder())).toEqual([]);
      // The failed put took no room: the one file this conversation may keep still fits.
      await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 3 });
    },
  );

  it('counts what a failed write could not remove, by measuring the folder again on the next put', async () => {
    const attachments = new FileAttachmentStore({ folder: folder(), limits: { maxBytes: 5 } });
    const failure = await failedPut({ attachments, flags: ['writeRecord', 'removal'] });

    expect(failure.reason).toBe('unavailable');
    expect(failure.message).not.toContain(temp.path());
    // The bytes stayed (3 bytes with no record: a write that is young is not removed).
    expect((await readdir(folder())).some((name) => name.endsWith('.bin'))).toBe(true);
    expect((await failureOf(attachments.put(FILE))).reason).toBe('quota_exceeded');
  });
});

describe('FileAttachmentStore when something other than storage fails', () => {
  it.each([
    ['a TypeError', new TypeError('a bug, not storage')],
    ['an error with a Node argument code', codedError({ code: 'ERR_INVALID_ARG_TYPE' })],
    ['an error with a Node range code', codedError({ code: 'ERR_OUT_OF_RANGE' })],
    ['an assertion failure', codedError({ code: 'ERR_ASSERTION' })],
  ])('rethrows %s as it is, instead of calling it unavailable', async (_what, bug) => {
    const attachments = new FileAttachmentStore({ folder: folder() });
    const stored = await attachments.put(FILE);

    failing.readError = bug;

    try {
      await expect(attachments.info(stored.attachment)).rejects.toBe(bug);
      await expect(attachments.read(stored.attachment)).rejects.toBe(bug);
    } finally {
      failing.readError = undefined;
    }
  });

  it('maps a system error (ENOSPC from a system call) to unavailable, with the error as its cause', async () => {
    const attachments = new FileAttachmentStore({ folder: folder() });
    const stored = await attachments.put(FILE);
    const full = codedError({ code: 'ENOSPC', syscall: 'open' });

    failing.readError = full;

    try {
      const failure = await failureOf(attachments.read(stored.attachment));

      expect(failure.reason).toBe('unavailable');
      expect(failure.cause).toBe(full);
    } finally {
      failing.readError = undefined;
    }
  });
});

describe.skipIf(!posix)('FileAttachmentStore when the folder cannot be flushed', () => {
  it.each(['EINVAL', 'ENOTSUP', 'EPERM', 'EBADF'])(
    'keeps the file when the file system refuses to flush a folder (%s)',
    async (code) => {
      const attachments = new FileAttachmentStore({ folder: folder() });

      failing.folderSyncCode = code;

      try {
        const stored = await attachments.put(FILE);

        expect((await readdir(folder())).sort()).toEqual(
          [`${stored.attachment}.bin`, `${stored.attachment}.json`].sort(),
        );
      } finally {
        failing.folderSyncCode = undefined;
      }
    },
  );

  it('fails the put on any other flush error, and leaves no bytes or record under their names', async () => {
    const attachments = new FileAttachmentStore({ folder: folder(), limits: { maxFiles: 1 } });

    failing.folderSyncCode = 'EIO';

    try {
      const failure = await failureOf(attachments.put(FILE));

      expect(failure.reason).toBe('unavailable');
      expect(failure.cause).toMatchObject({ cause: { code: 'EIO' } });
    } finally {
      failing.folderSyncCode = undefined;
    }

    // The bytes had been renamed into place before the flush failed: they are removed again.
    expect(await readdir(folder())).toEqual([]);
    await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 3 });
  });
});

describe('FileAttachmentStore retire while a put is in flight', () => {
  it('lets the running put finish, and resolves retire only after it', async () => {
    const attachments = new FileAttachmentStore({ folder: folder() });
    const held = holdNextWrite();
    const order: string[] = [];
    const running = attachments.put(FILE).then((stored) => {
      order.push('put');

      return stored;
    });

    await held.reached;

    const retiring = attachments.retire().then(() => order.push('retire'));

    // Retire is waiting for the put, which is held: give it the chance to resolve early.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual([]);

    held.release();

    const stored = await running;

    await retiring;
    expect(order).toEqual(['put', 'retire']);
    expect(stored.bytes).toBe(3);
    expect((await failureOf(attachments.put(FILE))).reason).toBe('unavailable');
  });

  it('runs a put queued behind the delete after resume, when the delete failed', async () => {
    const attachments = new FileAttachmentStore({ folder: folder(), limits: { maxFiles: 2 } });
    const held = holdNextWrite();
    const running = attachments.put(FILE);

    await held.reached;

    const retiring = attachments.retire();
    const queued = attachments.put(FILE);

    // The delete failed: the store goes back to work before the queued put's turn comes.
    attachments.resume();
    held.release();

    await expect(running).resolves.toMatchObject({ bytes: 3 });
    await retiring;
    await expect(queued).resolves.toMatchObject({ bytes: 3 });
    expect((await failureOf(attachments.put(FILE))).reason).toBe('quota_exceeded');
  });
});
