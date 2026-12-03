/**
 * What one conversation may keep of attachments: 1 GiB and 5,000 files. A model run attaches
 * screenshots and documents of a few MiB each, so a long conversation reaches hundreds, not
 * thousands; the limits exist so a runaway loop cannot fill the disk, and past them a put is refused
 * with a reason (`quota_exceeded`), never dropped.
 */
export const BYTES_PER_MIB = 1024 * 1024;
export const MAX_CONVERSATION_ATTACHMENT_BYTES = 1024 * BYTES_PER_MIB;
export const MAX_CONVERSATION_ATTACHMENTS = 5000;

/** An attachment is `<ref>.bin` (its bytes) and `<ref>.json` (its record, written after the bytes). */
export const ATTACHMENT_BYTES_EXTENSION = '.bin';
export const ATTACHMENT_RECORD_EXTENSION = '.json';

/** A write in progress is `<ref>.bin.<uuid>.tmp` (or `.json.<uuid>.tmp`). */
export const ATTACHMENT_TEMP_SUFFIX = '.tmp';

/**
 * A system error's code: `ENOSPC`, `EACCES`, `ENOTDIR`. Node's own `ERR_*` codes (a wrong argument
 * type, a value out of range) have an underscore and do not match: they are a caller's bug, not
 * storage failing.
 */
export const SYSTEM_ERRNO_CODE = /^E[A-Z0-9]+$/;

/**
 * What a file system answers when it cannot flush a folder (a network or FUSE mount, some
 * systems' permission model). The file is written and renamed by then; only the flush is refused.
 */
export const FOLDER_SYNC_UNSUPPORTED_CODES: readonly string[] = [
  'EINVAL',
  'ENOTSUP',
  'EPERM',
  'EBADF',
];

/** A record is a few hundred bytes (a name, a media type, up to eight facts); a bigger file is not one. */
export const ATTACHMENT_RECORD_MAX_BYTES = 64 * 1024;

/**
 * What a crash left (a temp file, bytes with no record, a record with no bytes) is removed once it
 * is this old. Younger files may be a write in flight, which another process could be making, so
 * they are left alone.
 */
export const ATTACHMENT_STRAY_MAX_AGE_MS = 60 * 60 * 1000;
