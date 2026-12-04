import { randomUUID } from 'node:crypto';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type {
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import {
  attachmentRefSchema,
  storedAttachmentSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import { StorageFileError } from '../errors/storage.errors.js';
import { SerialQueue } from '../serial-queue/serial-queue.service.js';
import { assertSafeRoot, namedPath } from '../safe-path/safe-path.helper.js';
import {
  assertPlainFolder,
  discardAfterFailure,
  ensureFolderInExistingParent,
  measureAttachments,
  readBytesFile,
  readRecordFile,
  regularFileSize,
  removeAttachmentFiles,
  writeBytesFile,
  writeRecordFile,
} from './attachment-files.helper.js';
import {
  ATTACHMENT_BYTES_EXTENSION,
  ATTACHMENT_RECORD_EXTENSION,
  MAX_CONVERSATION_ATTACHMENTS,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
} from './attachment-store.constants.js';
import type { AttachmentLimits, AttachmentUsage } from './attachment-store.types.js';
import {
  conversationNotFound,
  deleted,
  invalidAttachment,
  isStorageFailure,
  notFound,
  tooManyAttachments,
  tooManyBytes,
  unavailable,
} from './attachment-store.utils.js';

type PutParams = Parameters<AttachmentStore['put']>[0];

/**
 * One conversation's attachments on disk: `<folder>/<ref>.bin` holds the bytes and `<ref>.json`
 * the record (media type, name, facts, size). Both names come from the reference alone, a UUID
 * this store made, so nothing a caller or a file name says reaches a path. The bytes are written
 * first and the record last (each flushed, with its folder), so a record always has its bytes;
 * bytes with no record, a record with no bytes and temp files are a crash's, and are removed at
 * the first use once they are an hour old (a younger one may be another process's write in
 * flight). A read opens the record and the bytes without following a link or waiting on a pipe,
 * checks the record against the schema and the bytes against the recorded size: whatever does not
 * check is `unavailable`, never a success. A reference that is not a UUID, or has no files, is
 * `not_found`, so another conversation's reference is too. The folder goes with the conversation
 * when it is deleted, and a put never makes the conversation's own folder: for a conversation
 * that is not stored it is `not_found`.
 *
 * The quota (bytes and files) is measured from disk once, then counted as puts are accepted, so it
 * holds across a reopen; puts run one at a time, so concurrent ones cannot all pass the same
 * check. A put that fails drops the count, so the next put measures the disk again, including
 * what the failed one left behind if it could not remove it. Another process writing the same
 * folder can at most overshoot the quota; `FileConversationStore` keeps one store per
 * conversation. Every method rejects with an `AttachmentError`, and no message holds a path: the
 * failure behind it is on `cause`. Only storage failures become `unavailable`; a bug is rethrown.
 */
export class FileAttachmentStore implements AttachmentStore {
  readonly #folder: string;
  readonly #limits: AttachmentLimits;
  readonly #puts = new SerialQueue();
  #usage: AttachmentUsage | undefined;
  #retired = false;

  /**
   * `limits` is for tests: the real limits are too large to reach in one. `retired` makes the
   * store of a conversation that is already deleted: puts fail, nothing is found.
   */
  constructor(params: { folder: string; limits?: Partial<AttachmentLimits>; retired?: boolean }) {
    this.#retired = params.retired ?? false;
    this.#folder = assertSafeRoot(params.folder);
    this.#limits = {
      maxBytes: MAX_CONVERSATION_ATTACHMENT_BYTES,
      maxFiles: MAX_CONVERSATION_ATTACHMENTS,
      ...params.limits,
    };
  }

  /**
   * Keeps `bytes` and returns the reference with the size. Rejects `quota_exceeded` past the
   * conversation's bytes or files, `invalid_attachment` for what the record could not hold (an
   * empty or oversized file, a malformed name or facts), `unavailable` when storage fails or the
   * conversation was deleted. A failed put leaves no file and does not count against the quota.
   */
  put(params: PutParams): Promise<StoredAttachment> {
    return this.#guard(() => this.#puts.run(() => this.#put(params)));
  }

  info(ref: AttachmentRef): Promise<StoredAttachment> {
    return this.#guard(async () => {
      const stored = await this.#record(ref);

      await this.#assertBytes(stored);

      return stored;
    });
  }

  read(ref: AttachmentRef): Promise<{ attachment: StoredAttachment; bytes: Uint8Array }> {
    return this.#guard(async () => {
      const stored = await this.#record(ref);
      const bytes = await readBytesFile({
        file: this.#file({ ref: stored.attachment, extension: ATTACHMENT_BYTES_EXTENSION }),
        size: stored.bytes,
      });

      return { attachment: stored, bytes };
    });
  }

  /**
   * Removes the attachment `ref` and frees its room. The record goes first and the bytes last (a
   * put's order reversed), so a crash between the two leaves bytes with no record: not an
   * attachment, uncounted once old, and removed by the first use's cleanup, never a record with
   * no bytes and never a delete that undoes itself. It runs in the puts' queue, so it never
   * overlaps one. Resolves for a reference that is malformed, unknown, already deleted or of
   * another conversation, and for a retired store. A link, folder or damaged record is not
   * followed: it is `unavailable` and left alone, except that a damaged record of a regular file
   * is removed with its bytes, since nothing can read it.
   */
  delete(ref: AttachmentRef): Promise<void> {
    return this.#guard(() => this.#puts.run(() => this.#delete(ref)));
  }

  /**
   * For a conversation being deleted: its folder is about to go, and a put must not make it
   * again. A put whose turn comes while the store is retired is refused (`unavailable`), whether
   * it was queued before or made after this call; one whose turn comes after `resume` succeeds.
   * A put already running when this is called finishes (it is kept, then removed with the
   * folder), because this waits through the queue and resolves once it is done.
   */
  async retire(): Promise<void> {
    this.#retired = true;
    await this.#puts.run(async () => undefined);
  }

  /**
   * Undoes `retire` when the delete it belonged to failed, so the conversation keeps working.
   * The delete may have removed files, so the counted usage is dropped and the next put measures
   * the folder again.
   */
  resume(): void {
    this.#retired = false;
    this.#usage = undefined;
  }

  async #put(params: PutParams): Promise<StoredAttachment> {
    const { bytes, mediaType, name, facts } = params;

    if (this.#retired) throw deleted();
    await assertPlainFolder(this.#folder);

    const parsed = storedAttachmentSchema.safeParse({
      attachment: randomUUID(),
      mediaType,
      bytes: bytes.byteLength,
      ...(name !== undefined && { name }),
      ...(facts && { facts }),
    });

    if (!parsed.success) throw invalidAttachment();

    if (!(await ensureFolderInExistingParent(this.#folder))) throw conversationNotFound();

    const usage = await this.#usageOnDisk();

    this.#assertRoom({ usage, size: bytes.byteLength });

    try {
      await this.#writeBoth({ stored: parsed.data, bytes });
    } catch (caughtError) {
      // A write that failed may have left a file it could not remove: measure the folder again
      // (which counts it) rather than guess what is on disk.
      this.#usage = undefined;
      throw caughtError;
    }

    usage.bytes += bytes.byteLength;
    usage.files += 1;

    return parsed.data;
  }

  async #delete(ref: AttachmentRef): Promise<void> {
    const id = attachmentRefSchema.safeParse(ref);

    if (!id.success || this.#retired) return;
    await assertPlainFolder(this.#folder);

    const recordFile = this.#file({ ref: id.data, extension: ATTACHMENT_RECORD_EXTENSION });
    const bytesFile = this.#file({ ref: id.data, extension: ATTACHMENT_BYTES_EXTENSION });

    let freed: number | undefined;

    try {
      freed = await removeAttachmentFiles({ recordFile, bytesFile });
    } catch (caughtError) {
      // It may have removed the record and not the bytes: measure the folder again.
      this.#usage = undefined;
      throw caughtError;
    }

    if (freed === undefined) return;

    if (this.#usage && freed >= 0) {
      this.#usage.bytes -= freed;
      this.#usage.files -= 1;
    } else {
      // Damaged files were not counted as one attachment: measure the folder again.
      this.#usage = undefined;
    }
  }

  #assertRoom(params: { usage: AttachmentUsage; size: number }): void {
    const { usage, size } = params;

    if (usage.files >= this.#limits.maxFiles) throw tooManyAttachments(this.#limits.maxFiles);

    if (usage.bytes + size > this.#limits.maxBytes) {
      throw tooManyBytes({ held: usage.bytes, maxBytes: this.#limits.maxBytes });
    }
  }

  /**
   * Bytes first, record last, so a record always has its bytes; a record that fails to write takes
   * its bytes (and any record file) with it.
   */
  async #writeBoth(params: { stored: StoredAttachment; bytes: Uint8Array }): Promise<void> {
    const { stored, bytes } = params;
    const ref = stored.attachment;
    const bytesFile = this.#file({ ref, extension: ATTACHMENT_BYTES_EXTENSION });
    const recordFile = this.#file({ ref, extension: ATTACHMENT_RECORD_EXTENSION });

    await writeBytesFile({ file: bytesFile, bytes });

    try {
      await writeRecordFile({ file: recordFile, stored });
    } catch (caughtError) {
      await discardAfterFailure({ files: [recordFile, bytesFile], failure: caughtError });
    }
  }

  /** What is on disk now, read once; a failed read is not kept, so the next put tries again. */
  async #usageOnDisk(): Promise<AttachmentUsage> {
    this.#usage ??= await measureAttachments(this.#folder);

    return this.#usage;
  }

  /** The validated record of `ref`; `not_found` for a reference that is not ours or has no record. */
  async #record(ref: AttachmentRef): Promise<StoredAttachment> {
    const id = attachmentRefSchema.safeParse(ref);

    if (!id.success) throw notFound();
    await assertPlainFolder(this.#folder);

    const file = this.#file({ ref: id.data, extension: ATTACHMENT_RECORD_EXTENSION });

    const stored = await readRecordFile(file);

    if (!stored) throw notFound();

    if (stored.attachment !== id.data) {
      throw new StorageFileError({ file, cause: undefined, reason: 'it names another attachment' });
    }

    return stored;
  }

  /** A record whose bytes are missing or of another size is damaged, not an attachment. */
  async #assertBytes(stored: StoredAttachment): Promise<void> {
    const file = this.#file({ ref: stored.attachment, extension: ATTACHMENT_BYTES_EXTENSION });

    if ((await regularFileSize(file)) !== stored.bytes) {
      throw new StorageFileError({
        file,
        cause: undefined,
        reason: 'it is missing or not the size its record says',
      });
    }
  }

  #file(params: { ref: string; extension: string }): string {
    return namedPath({ folder: this.#folder, name: params.ref, extension: params.extension });
  }

  /**
   * A storage failure (a file error, a system error) is `unavailable` with its cause kept on it;
   * an `AttachmentError` passes; anything else is a bug and is rethrown as it is.
   */
  async #guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (caughtError) {
      if (caughtError instanceof AttachmentError) throw caughtError;
      if (isStorageFailure(caughtError)) throw unavailable(caughtError);
      throw caughtError;
    }
  }
}
