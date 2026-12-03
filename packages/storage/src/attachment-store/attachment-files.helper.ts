import { constants } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, mkdir, open, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { now } from '@sheavly/core/clock/clock.helper';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import {
  attachmentRefSchema,
  storedAttachmentSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import { errorCode, errorMessage } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { PRIVATE_FILE_MODE, PRIVATE_FOLDER_MODE } from '../json-file/json-file.constants.js';
import { replaceFile } from '../json-file/json-file.helper.js';
import {
  ATTACHMENT_BYTES_EXTENSION,
  ATTACHMENT_RECORD_EXTENSION,
  ATTACHMENT_RECORD_MAX_BYTES,
  ATTACHMENT_STRAY_MAX_AGE_MS,
  ATTACHMENT_TEMP_SUFFIX,
  FOLDER_SYNC_UNSUPPORTED_CODES,
} from './attachment-store.constants.js';
import type { AttachmentUsage } from './attachment-store.types.js';
import { isMissingEntry } from './attachment-store.utils.js';

/**
 * Removes `files` after the failure `failure`, then throws it as a `StorageFileError` (the
 * write's own, or one made for it). When a removal fails too, the error says so and holds both
 * failures, so a stray file is never hidden behind the write's own error.
 */
export async function discardAfterFailure(params: {
  files: readonly string[];
  failure: unknown;
}): Promise<never> {
  const { files, failure } = params;
  const cleanupFailures: unknown[] = [];

  for (const file of files) {
    try {
      await rm(file, { force: true });
    } catch (caughtError) {
      cleanupFailures.push(caughtError);
    }
  }

  const [first] = cleanupFailures;

  if (first === undefined) {
    throw failure instanceof StorageFileError
      ? failure
      : new StorageFileError({ file: files[0] ?? '', cause: failure });
  }

  throw new StorageFileError({
    file: files[0] ?? '',
    cause: new AggregateError([failure, ...cleanupFailures], 'The write and its cleanup failed'),
    reason: `${errorMessage(failure)}; and what it left could not be removed: ${errorMessage(first)}`,
  });
}

/**
 * Makes `folder` (one level, with its private mode) when its parent already exists, and says
 * whether it could: `false` when the parent is missing, so a put for a conversation that was never
 * stored cannot make the conversation's own folder. A parent that is not a folder throws.
 */
export async function ensureFolderInExistingParent(folder: string): Promise<boolean> {
  const parent = path.dirname(folder);

  try {
    if (!(await lstat(parent)).isDirectory()) {
      throw new StorageFileError({ file: parent, cause: undefined, reason: 'it is not a folder' });
    }
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return false;
    throw caughtError;
  }

  try {
    await mkdir(folder, { mode: PRIVATE_FOLDER_MODE });
  } catch (caughtError) {
    // Already there is the usual case; a folder that is not one is caught by `assertPlainFolder`.
    if (errorCode(caughtError) !== 'EEXIST') throw caughtError;
  }

  return true;
}

/**
 * Writes `bytes` to `file` whole or not at all (see `writeFileAtomically`). Written before the
 * attachment's record, so a record always has its bytes. A failure after the rename (the folder
 * flush) removes `file` too, so no bytes file is left under its final name without a record.
 */
export async function writeBytesFile(params: { file: string; bytes: Uint8Array }): Promise<void> {
  try {
    await writeFileAtomically({ file: params.file, data: params.bytes });
  } catch (caughtError) {
    await discardAfterFailure({ files: [params.file], failure: caughtError });
  }
}

/**
 * Writes `stored` as the record `file`, the way the bytes are written. Written after the bytes:
 * a crash between the two leaves bytes with no record, which are removed once they are old.
 */
export async function writeRecordFile(params: {
  file: string;
  stored: StoredAttachment;
}): Promise<void> {
  await writeFileAtomically({
    file: params.file,
    data: Buffer.from(`${JSON.stringify(params.stored, null, 2)}\n`),
  });
}

/**
 * Writes `data` to a temp file beside `file`, created exclusively (so a planted link is never
 * written through), flushes it, renames it into place and flushes the folder, so the new name
 * survives a power loss. A failure removes the temp file and leaves `file` as it was. Private to
 * the user where the system has file modes. The folder must exist. Throws a `StorageFileError`.
 * Raw file calls on purpose: `writeJsonFile` writes text and does not flush the folder.
 */
async function writeFileAtomically(params: { file: string; data: Uint8Array }): Promise<void> {
  const { file, data } = params;
  const temp = `${file}.${randomUUID()}${ATTACHMENT_TEMP_SUFFIX}`;

  try {
    const handle = await open(temp, 'wx', PRIVATE_FILE_MODE);

    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }

    await replaceFile({ from: temp, to: file });
    await syncFolder(path.dirname(file));
  } catch (caughtError) {
    await discardAfterFailure({ files: [temp], failure: caughtError });
  }
}

/** Flushes the folder's entries; Windows cannot open a folder, and there the rename is all there is. */
async function syncFolder(folder: string): Promise<void> {
  if (process.platform === 'win32') return;

  try {
    const handle = await open(folder, constants.O_RDONLY);

    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (caughtError) {
    // Some file systems refuse to flush a folder: the file is already renamed into place, so only
    // those codes are ignored. Any other failure (EIO, ENOSPC) means the name may not last.
    if (!FOLDER_SYNC_UNSUPPORTED_CODES.includes(errorCode(caughtError) ?? '')) throw caughtError;
  }
}

/**
 * Opens `file` for reading and checks it is a regular file. Never follows a link (`O_NOFOLLOW`)
 * and never waits for a writer (`O_NONBLOCK`): a pipe or device planted under the name would
 * otherwise block the read for ever. Where a system has no `O_NOFOLLOW` (Windows) a link is
 * refused by `lstat` first; the check and the open are then two steps, the best that system offers.
 * A missing file rejects with the system's `ENOENT`; anything that is not a regular file throws.
 */
async function openRegularFile(file: string): Promise<FileHandle> {
  const noFollow = constants.O_NOFOLLOW ?? 0;

  if (noFollow === 0 && !(await lstat(file)).isFile()) {
    throw new StorageFileError({ file, cause: undefined, reason: 'it is not a regular file' });
  }

  const handle = await open(file, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));

  try {
    if (!(await handle.stat()).isFile()) {
      throw new StorageFileError({ file, cause: undefined, reason: 'it is not a regular file' });
    }
  } catch (caughtError) {
    await handle.close();
    throw caughtError;
  }

  return handle;
}

/** Up to `limit` bytes from the start of `handle`: a file that grew since it was checked is cut off. */
async function readAtMost(params: { handle: FileHandle; limit: number }): Promise<Buffer> {
  const { handle, limit } = params;
  const buffer = Buffer.alloc(limit);
  let filled = 0;

  while (filled < limit) {
    const { bytesRead } = await handle.read(buffer, filled, limit - filled, filled);

    if (bytesRead === 0) break;
    filled += bytesRead;
  }

  return buffer.subarray(0, filled);
}

/**
 * The bytes of `file`, which must be a regular file (never a link or a pipe: see `openRegularFile`)
 * of exactly `size` bytes. At most `size + 1` bytes are ever read, so a file that grew meanwhile
 * cannot make a bigger buffer. Anything else throws, so a truncated or swapped file is never read
 * as the attachment.
 */
export async function readBytesFile(params: { file: string; size: number }): Promise<Uint8Array> {
  const { file, size } = params;
  const handle = await openRegularFile(file);

  try {
    const bytes = await readAtMost({ handle, limit: size + 1 });

    if (bytes.byteLength !== size) {
      throw new StorageFileError({ file, cause: undefined, reason: 'it is not the stored size' });
    }

    return bytes;
  } finally {
    await handle.close();
  }
}

/**
 * The record in `file`, validated, or `undefined` when there is no such file. It is opened as
 * `openRegularFile` says and read to at most `ATTACHMENT_RECORD_MAX_BYTES`; one that is larger, not
 * JSON or not a record throws a `StorageFileError` that never shows what the file holds (a name
 * is private).
 */
export async function readRecordFile(file: string): Promise<StoredAttachment | undefined> {
  let handle: FileHandle;

  try {
    handle = await openRegularFile(file);
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return undefined;
    throw caughtError;
  }

  let text: string;

  try {
    const bytes = await readAtMost({ handle, limit: ATTACHMENT_RECORD_MAX_BYTES + 1 });

    if (bytes.byteLength > ATTACHMENT_RECORD_MAX_BYTES) {
      throw new StorageFileError({
        file,
        cause: undefined,
        reason: 'it is too large for a record',
      });
    }

    text = bytes.toString('utf8');
  } finally {
    await handle.close();
  }

  return parseRecord({ file, text });
}

/** The parsed JSON, or `undefined` for text that is not JSON: the parser's message would quote it. */
function jsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (caughtError) {
    if (caughtError instanceof SyntaxError) return undefined;
    throw caughtError;
  }
}

/** The record in `text`; text that is not JSON is not a record, and the error never shows it. */
function parseRecord(params: { file: string; text: string }): StoredAttachment {
  const { file, text } = params;
  const parsed = storedAttachmentSchema.safeParse(jsonOrUndefined(text));

  if (!parsed.success) {
    throw new StorageFileError({
      file,
      cause: undefined,
      reason: 'it is not an attachment record',
    });
  }

  return parsed.data;
}

/**
 * The size of the regular file `file`, or `undefined` when there is none. A link, a folder or
 * anything else throws: the store only ever makes regular files, so one that is not was put there.
 */
export async function regularFileSize(file: string): Promise<number | undefined> {
  try {
    const info = await lstat(file);

    if (!info.isFile()) {
      throw new StorageFileError({ file, cause: undefined, reason: 'it is not a regular file' });
    }

    return info.size;
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return undefined;
    throw caughtError;
  }
}

/**
 * Removes an attachment's record and then its bytes, the reverse of how they were written, so a
 * crash between the two leaves bytes with no record (a stray that goes once old), never a record
 * with no bytes. Returns `undefined` when there is no record (nothing to remove), else the bytes
 * the attachment counted for, or `-1` when its record or bytes did not check (it was not counted
 * as one attachment). A link or folder under either name throws before anything is removed, and
 * is never followed; a damaged record that is a regular file is removed.
 */
export async function removeAttachmentFiles(params: {
  recordFile: string;
  bytesFile: string;
}): Promise<number | undefined> {
  const { recordFile, bytesFile } = params;

  if ((await regularFileSize(recordFile)) === undefined) return undefined;

  const size = await regularFileSize(bytesFile);
  let intact = true;

  try {
    await readRecordFile(recordFile);
  } catch (caughtError) {
    // Only a record that does not check is damaged; a failing disk stays a failure.
    if (!(caughtError instanceof StorageFileError)) throw caughtError;
    intact = false;
  }

  await rm(recordFile, { force: true });
  await rm(bytesFile, { force: true });

  return intact && size !== undefined ? size : -1;
}

/** Throws when `folder` exists and is a link or not a folder: nothing is read through it. */
export async function assertPlainFolder(folder: string): Promise<void> {
  try {
    if (!(await lstat(folder)).isDirectory()) {
      throw new StorageFileError({ file: folder, cause: undefined, reason: 'it is not a folder' });
    }
  } catch (caughtError) {
    if (!isMissingEntry(caughtError)) throw caughtError;
  }
}

/**
 * What `folder` holds: the bytes and the number of attachments that have both files, plus the
 * bytes of files a write may still be making (they take room, though they are not attachments).
 * It also removes what a crash left, but only what is older than `ATTACHMENT_STRAY_MAX_AGE_MS`
 * (by modification time): temp files, bytes with no record, and a record with no bytes (a delete
 * that stopped partway). A younger one may be another process's write in flight and is left
 * alone. Links and folders are never followed, counted or removed; and a file whose partner is a
 * link or a folder (anything but absent) is not an orphan, so it and its partner are left alone.
 */
export async function measureAttachments(folder: string): Promise<AttachmentUsage> {
  let entries;

  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return { bytes: 0, files: 0 };
    throw caughtError;
  }

  const names = new Set(entries.map((entry) => entry.name));
  // File modification times are wall-clock, while `now()` is the repo's one clock read (lint bans
  // `Date.now()`); a test that fixes the clock must also set the times of the files it ages.
  const cutoff = now() - ATTACHMENT_STRAY_MAX_AGE_MS;
  const usage = { bytes: 0, files: 0 };

  for (const entry of entries) {
    if (entry.isFile()) await settleEntry({ folder, name: entry.name, names, usage, cutoff });
  }

  return usage;
}

/** True only when `ENOENT` says `file` is not there; a link or a folder under the name is something. */
async function isAbsent(file: string): Promise<boolean> {
  try {
    await lstat(file);

    return false;
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return true;
    throw caughtError;
  }
}

/** Counts or removes the one file `name` of the folder, as `measureAttachments` says. */
async function settleEntry(params: {
  folder: string;
  name: string;
  names: ReadonlySet<string>;
  usage: AttachmentUsage;
  cutoff: number;
}): Promise<void> {
  const { folder, name, names, usage, cutoff } = params;
  const file = path.join(folder, name);

  if (name.endsWith(ATTACHMENT_TEMP_SUFFIX)) {
    usage.bytes += await settleStray({ file, cutoff });

    return;
  }

  if (name.endsWith(ATTACHMENT_BYTES_EXTENSION)) {
    await settleBytesFile({ file, names, usage, cutoff });

    return;
  }

  if (!name.endsWith(ATTACHMENT_RECORD_EXTENSION)) return;

  const ref = name.slice(0, -ATTACHMENT_RECORD_EXTENSION.length);
  const partner = `${ref}${ATTACHMENT_BYTES_EXTENSION}`;

  if (!attachmentRefSchema.safeParse(ref).success || names.has(partner)) return;

  // A record with no bytes is a delete that stopped partway: nothing to count, and it goes once old.
  if (await isAbsent(path.join(folder, partner))) await settleStray({ file, cutoff });
}

/** A bytes file with its record is an attachment; without one it is a write in flight or a crash's. */
async function settleBytesFile(params: {
  file: string;
  names: ReadonlySet<string>;
  usage: AttachmentUsage;
  cutoff: number;
}): Promise<void> {
  const { file, names, usage, cutoff } = params;
  const base = path.basename(file);
  const ref = base.slice(0, -ATTACHMENT_BYTES_EXTENSION.length);

  if (!attachmentRefSchema.safeParse(ref).success) return;

  const partner = `${ref}${ATTACHMENT_RECORD_EXTENSION}`;

  if (!names.has(partner)) {
    if (await isAbsent(path.join(path.dirname(file), partner))) {
      usage.bytes += await settleStray({ file, cutoff });
    }

    return;
  }

  const size = await regularFileSize(file);

  if (size === undefined) return;
  usage.bytes += size;
  usage.files += 1;
}

/** Removes `file` when it was last written before `cutoff`; otherwise its size, which is what it holds. */
async function settleStray(params: { file: string; cutoff: number }): Promise<number> {
  const { file, cutoff } = params;

  try {
    const info = await lstat(file);

    if (info.mtimeMs >= cutoff) return info.size;
    await rm(file, { force: true });

    return 0;
  } catch (caughtError) {
    if (isMissingEntry(caughtError)) return 0;
    throw caughtError;
  }
}
