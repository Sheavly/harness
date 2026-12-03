import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError, UnsafePathError } from '../errors/storage.errors.js';
import { BYTES_PER_MIB, SYSTEM_ERRNO_CODE } from './attachment-store.constants.js';

/** The error for a reference this conversation does not have, whoever made the reference. */
export function notFound(): AttachmentError {
  return new AttachmentError({
    reason: 'not_found',
    message:
      'No such attachment in this conversation. It may never have existed, or belong to another conversation.',
  });
}

/** Storage failed. The cause may name a path, so it stays on `cause` and never in the message. */
export function unavailable(cause: unknown): AttachmentError {
  return new AttachmentError({
    reason: 'unavailable',
    message:
      'The attachment is unavailable: storage failed or what is stored is damaged. Attach the file again.',
    cause,
  });
}

/** A put for a conversation that was never stored: its folder is not made for it. */
export function conversationNotFound(): AttachmentError {
  return new AttachmentError({
    reason: 'not_found',
    message: 'No such conversation: nothing can be attached to a conversation that is not stored.',
  });
}

/**
 * True for what storage failing looks like: a file or path error of this package, or a system
 * error (`ENOSPC`, `EACCES`: a code of `E` and capitals). Node's `ERR_*` codes are a caller's
 * bug (a wrong argument), so they and anything else must stay visible, not become `unavailable`.
 */
export function isStorageFailure(caughtError: unknown): boolean {
  if (caughtError instanceof StorageFileError || caughtError instanceof UnsafePathError) {
    return true;
  }

  const code = errorCode(caughtError);

  return code !== undefined && SYSTEM_ERRNO_CODE.test(code);
}

/**
 * True when `ENOENT` says the entry is not there. Unlike `isMissingPath`, `ENOTDIR` is not: a
 * parent that is not a folder is a damaged store, not an absent one.
 */
export function isMissingEntry(caughtError: unknown): boolean {
  return errorCode(caughtError) === 'ENOENT';
}

/** The conversation was deleted, so nothing more is stored for it. */
export function deleted(): AttachmentError {
  return new AttachmentError({
    reason: 'unavailable',
    message: 'Attachments are unavailable: this conversation was deleted.',
  });
}

export function tooManyAttachments(maxFiles: number): AttachmentError {
  return new AttachmentError({
    reason: 'quota_exceeded',
    message: `This conversation already stores ${String(maxFiles)} attachments, the most it keeps. Continue without attaching more files, or start a new conversation.`,
  });
}

export function tooManyBytes(params: { held: number; maxBytes: number }): AttachmentError {
  const mebibytes = (bytes: number) => String(Math.ceil(bytes / BYTES_PER_MIB));

  return new AttachmentError({
    reason: 'quota_exceeded',
    message: `This conversation's attachments already take ${mebibytes(params.held)} MiB of the ${mebibytes(params.maxBytes)} MiB it may keep, and this file does not fit. Attach a smaller file, or start a new conversation.`,
  });
}

/** What cannot be read back is not kept: an empty file, or a name, type or size the record refuses. */
export function invalidAttachment(): AttachmentError {
  return new AttachmentError({
    reason: 'invalid_attachment',
    message:
      'This file cannot be stored: it is empty or too large, or its name, type or facts are not valid.',
  });
}
