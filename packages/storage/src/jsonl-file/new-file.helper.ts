import { link, lstat, mkdir, open, rmdir } from 'node:fs/promises';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { errorCode, isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { PRIVATE_FILE_MODE, PRIVATE_FOLDER_MODE } from '../json-file/json-file.constants.js';
import { removeTextFile } from '../json-file/json-file.helper.js';
import { NEW_LOG_BLOCK_CHARS } from './jsonl-file.constants.js';

/** Runs a file system call, and gives a failure of it as a `StorageFileError` naming `file`. */
async function onFile<TResult>(params: {
  file: string;
  run: () => Promise<TResult>;
}): Promise<TResult> {
  try {
    return await params.run();
  } catch (caughtError) {
    throw new StorageFileError({ file: params.file, cause: caughtError });
  }
}

/**
 * Writes `values` to `file` as a JSON line each, the way `appendJsonLine` writes one, and makes the
 * file durable and of `mode` (the umask can strip or widen the one `open` is given). The values are
 * taken one at a time and written in blocks, so a log is never held whole. The file is made new:
 * one already there is not ours to replace, and a `StorageFileError` says so. Whole or part, it is
 * left when this fails, for the caller to remove. Throws a `quota` `StoreError` when the log would
 * be past `maxBytes`, whatever the values throw, and a `StorageFileError` when the disk fails.
 * Returns the bytes written.
 */
export async function writeNewJsonLog(params: {
  file: string;
  mode: number;
  values: AsyncIterable<unknown>;
  maxBytes: number;
}): Promise<number> {
  const { file, mode, values, maxBytes } = params;
  const handle = await onFile({ file, run: async () => open(file, 'wx', mode) });
  let pending = '';
  let bytes = 0;

  try {
    for await (const value of values) {
      const line = `${JSON.stringify(value)}\n`;

      bytes += Buffer.byteLength(line);

      if (bytes > maxBytes) {
        throw new StoreError({
          reason: 'quota',
          message: `A new log would be past ${String(maxBytes)} bytes, the size of a channel`,
        });
      }

      pending += line;

      if (pending.length >= NEW_LOG_BLOCK_CHARS) {
        await onFile({ file, run: async () => handle.writeFile(pending) });
        pending = '';
      }
    }

    await onFile({
      file,
      run: async () => {
        await handle.writeFile(pending);
        await handle.sync();
        await handle.chmod(mode);
      },
    });
  } finally {
    await onFile({ file, run: async () => handle.close() });
  }

  return bytes;
}

/**
 * Makes `file` with `text` in it, private to the user, and only if there is none: a second attempt
 * finds the first's and gets a `StorageFileError` (`EEXIST`) without having touched it. It is
 * durable when this returns; one that could not be written whole is removed again.
 */
export async function createFileOnce(params: { file: string; text: string }): Promise<void> {
  const { file, text } = params;
  const handle = await onFile({ file, run: async () => open(file, 'wx', PRIVATE_FILE_MODE) });

  try {
    await onFile({
      file,
      run: async () => {
        await handle.writeFile(text);
        await handle.sync();
      },
    });
  } catch (caughtError) {
    await onFile({ file, run: async () => handle.close() });
    await removeTextFile({ file });
    throw caughtError;
  }

  await onFile({ file, run: async () => handle.close() });
}

/**
 * Puts the file `from` at `to` only if nothing is at `to` (a file, a link, a folder): the same file
 * (`from`'s inode) is linked there, so a second writer's file is never replaced, which a rename
 * would do. Answers `false` when `to` was taken, having changed nothing. `from` is left in place for
 * the caller to remove with its folder. Throws a `StorageFileError` naming `to` for any other
 * failure.
 */
export async function linkFileOnce(params: { from: string; to: string }): Promise<boolean> {
  const { from, to } = params;

  try {
    await link(from, to);

    return true;
  } catch (caughtError) {
    if (errorCode(caughtError) === 'EEXIST') return false;

    throw new StorageFileError({ file: to, cause: caughtError });
  }
}

/**
 * Makes what was done in `folder` (a file made, renamed or removed in it) durable. Windows cannot
 * open a folder to sync it, so nothing is done there. Throws a `StorageFileError`.
 */
export async function syncFolder(folder: string): Promise<void> {
  if (process.platform === 'win32') return;

  await onFile({
    file: folder,
    run: async () => {
      const handle = await open(folder, 'r');

      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
  });
}

/**
 * Makes `folder` and the ones above it that are missing, private to the user, and says whether it
 * was made now (`false` when it was there). A `folder` that is there and is not a real directory (a
 * link, a file) is refused with a `failed` `StoreError`, so nothing is ever moved through a link.
 * Throws a `StorageFileError`.
 */
export async function makePrivateFolder(folder: string): Promise<boolean> {
  await assertNotLinked(folder);

  const made = await onFile({
    file: folder,
    run: async () => mkdir(folder, { recursive: true, mode: PRIVATE_FOLDER_MODE }),
  });

  return made !== undefined;
}

/** Passes when `folder` is not there or is a real directory; `lstat` does not follow a link. */
async function assertNotLinked(folder: string): Promise<void> {
  const found = await onFile({
    file: folder,
    run: async () => {
      try {
        return await lstat(folder);
      } catch (caughtError) {
        if (isMissingPath(caughtError)) return undefined;
        throw caughtError;
      }
    },
  });

  if (found === undefined || found.isDirectory()) return;

  throw new StoreError({
    reason: 'failed',
    message: `${folder} is not a real folder (a link or a file), so nothing is moved into it`,
  });
}

/** Removes `folder` if it is empty (never what is in it). Throws a `StorageFileError` otherwise. */
export async function removeEmptyFolder(folder: string): Promise<void> {
  await onFile({ file: folder, run: async () => rmdir(folder) });
}
