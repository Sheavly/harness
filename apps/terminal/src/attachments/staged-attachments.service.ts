import path from 'node:path';
import {
  attachmentReference,
  inlineAttachment,
} from '@sheavly/client/attachment/attachment-input.helper';
import type { UploadFile } from '@sheavly/client/client/client.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from '@sheavly/protocol/attachment/attachment.constants';
import type {
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { attachmentNameSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { UploadCancelledError } from '../errors/upload.errors.js';
import {
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
} from './attachment-files.constants.js';
import { extensionOf, mediaTypeOfFile } from './attachment-files.utils.js';
import { unknownExtensionReason } from './attachment-messages.utils.js';
import type { SentFiles, StagedFile, StageOutcome } from './attachments.types.js';
import { readBoundedFile } from './bounded-file.helper.js';

/**
 * The files a person staged (`/attach`) for their next message, read when staged: a file that
 * changes afterwards is sent as it was. A file is a regular file (a link to one is followed, and
 * an absolute path is fine: the person typing it chose it), 1 byte up to `MAX_ATTACHMENT_FILE_BYTES`,
 * with a media type from its extension; all staged files together stay under
 * `MAX_ATTACHMENT_TOTAL_BYTES` and `MAX_ATTACHMENTS_PER_MESSAGE`, which is what an inline prompt
 * body takes. A file that is refused stages nothing and is said, never thrown. The file is read
 * from one handle, at most the limit and one byte more (`readBoundedFile`). Overlapping `stage`
 * calls share the limits: they are checked again when a read is done, in the same step that
 * stages the file, so the ones that fit are staged and the rest are refused.
 */
export class StagedAttachments {
  readonly #files: StagedFile[] = [];

  /** The staged files, in the order they were staged. */
  get files(): readonly StagedFile[] {
    return this.#files;
  }

  /** What to send with the next message. */
  get inputs(): AttachmentInput[] {
    return this.#files.map(({ input }) => input);
  }

  /**
   * Stages each of `paths` (relative to `cwd` unless absolute), in order; each has its outcome.
   * With `upload`, a file over what the prompt's body takes is read up to what the server accepts
   * and sent by upload (`stageUpload`); without it such a file is refused.
   */
  async stage(params: {
    cwd: string;
    paths: readonly string[];
    upload?: (file: UploadFile) => Promise<StoredAttachment>;
  }): Promise<StageOutcome[]> {
    const outcomes: StageOutcome[] = [];

    for (const typed of params.paths) {
      outcomes.push(await this.#stageOne({ cwd: params.cwd, typed, upload: params.upload }));
    }

    return outcomes;
  }

  /**
   * Uploads `bytes` that are no file on disk (a clipboard image) to the conversation through
   * `upload`, and stages the reference it answers: the way a file too large for the prompt's body
   * is sent. An uploaded file counts towards the number of files and the unique names, not towards
   * the inline bytes. A refusal (the backend's, a name or a limit) stages nothing and is said,
   * never thrown; any other failure (the connection) is the caller's. The limits are checked
   * before the upload, so a file that cannot be staged is never sent, and again after it, as
   * `stage` does: a file that lost the race to overlapping calls stays uploaded, which the backend
   * keeps until the conversation is deleted.
   */
  async stageUpload(params: {
    name: string;
    mediaType: string;
    bytes: Uint8Array;
    upload: (file: UploadFile) => Promise<StoredAttachment>;
  }): Promise<StageOutcome> {
    const { name, mediaType, bytes, upload } = params;
    const refused = (reason: string): StageOutcome => ({ kind: 'refused', path: name, reason });
    const valid = attachmentNameSchema.safeParse(name);

    if (!valid.success) return refused('its name is not a valid attachment name');

    // What the server takes, checked here too: bytes from the clipboard have had no bounded read,
    // and a file it would refuse is not sent first.
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      return refused(
        `holds ${String(bytes.byteLength)} bytes; a file must hold 1 to ${String(MAX_ATTACHMENT_BYTES)}`,
      );
    }

    const early = this.#refusalFor({ name: valid.data, inlineBytes: 0 });

    if (early !== undefined) return refused(early);

    const stored = await this.#uploaded({ upload, file: { bytes, mediaType, name: valid.data } });

    if (typeof stored === 'string') return refused(stored);

    const late = this.#refusalFor({ name: valid.data, inlineBytes: 0 });

    if (late !== undefined) return refused(late);

    const file: StagedFile = {
      input: attachmentReference(stored),
      label: { mediaType: stored.mediaType, name: valid.data, bytes: stored.bytes },
    };

    this.#files.push(file);

    return { kind: 'staged', file };
  }

  /** What the next message carries, and which staged files that is: see `removeSent`. */
  takeSent(): SentFiles {
    return { inputs: this.inputs, files: [...this.#files] };
  }

  /** Takes off exactly the files of `sent`; any staged after it was taken stay staged. */
  removeSent(sent: SentFiles): void {
    for (const file of sent.files) {
      const index = this.#files.indexOf(file);

      if (index >= 0) this.#files.splice(index, 1);
    }
  }

  /** Takes off the file called `name`, or every one without a name; the names removed. */
  detach(name?: string): string[] {
    const removed = this.#files.filter(({ label }) => name === undefined || label.name === name);

    for (const file of removed) this.#files.splice(this.#files.indexOf(file), 1);

    return removed.map(({ label }) => label.name);
  }

  async #stageOne(params: {
    cwd: string;
    typed: string;
    upload: ((file: UploadFile) => Promise<StoredAttachment>) | undefined;
  }): Promise<StageOutcome> {
    const { cwd, typed, upload } = params;
    const refused = (reason: string): StageOutcome => ({ kind: 'refused', path: typed, reason });
    const mediaType = mediaTypeOfFile(typed);
    const name = attachmentNameSchema.safeParse(path.basename(typed));

    if (mediaType === undefined) return refused(unknownExtensionReason(extensionOf(typed)));
    if (!name.success) return refused('its name is not a valid attachment name');

    // Checked before the read to refuse early, and again after it: another `stage` may have
    // staged files while this one read, and the check and the push below share no `await`.
    const early = this.#refusalFor({ name: name.data, inlineBytes: 0 });

    if (early !== undefined) return refused(early);

    const maxBytes = upload ? MAX_ATTACHMENT_BYTES : MAX_ATTACHMENT_FILE_BYTES;
    const read = await this.#read({ file: path.resolve(cwd, typed), maxBytes });

    if (typeof read === 'string') return refused(read);

    if (upload && read.byteLength > MAX_ATTACHMENT_FILE_BYTES) {
      const sent = await this.stageUpload({ name: name.data, mediaType, bytes: read, upload });

      // The refusal is about the file as typed, as every other refusal here is.
      return sent.kind === 'refused' ? { ...sent, path: typed } : sent;
    }

    const late = this.#refusalFor({ name: name.data, inlineBytes: read.byteLength });

    if (late !== undefined) return refused(late);

    const file: StagedFile = {
      input: inlineAttachment({ bytes: read, mediaType, name: name.data }),
      label: { mediaType, name: name.data, bytes: read.byteLength },
    };

    this.#files.push(file);

    return { kind: 'staged', file };
  }

  /**
   * Why a file called `name` that adds `inlineBytes` to the prompt's body (none for an uploaded
   * file, which travels as a reference) cannot join the staged ones now, or none.
   */
  #refusalFor(params: { name: string; inlineBytes: number }): string | undefined {
    const { name, inlineBytes } = params;

    if (this.#files.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      return `a message takes at most ${String(MAX_ATTACHMENTS_PER_MESSAGE)} files`;
    }

    if (this.#files.some(({ label }) => label.name === name)) {
      return 'a file with that name is already staged; /detach it first';
    }

    const inline = this.#files.reduce(
      (sum, { input, label }) => ('attachment' in input ? sum : sum + label.bytes),
      0,
    );

    return inline + inlineBytes > MAX_ATTACHMENT_TOTAL_BYTES
      ? `the staged files may hold ${String(MAX_ATTACHMENT_TOTAL_BYTES)} bytes together`
      : undefined;
  }

  /** The record the backend kept for `file`, or its reason for refusing it. */
  async #uploaded(params: {
    upload: (file: UploadFile) => Promise<StoredAttachment>;
    file: UploadFile;
  }): Promise<StoredAttachment | string> {
    try {
      return await params.upload(params.file);
    } catch (caughtError) {
      // A refusal says what is wrong with this file, and a cancel is what the user asked for: both
      // are the user's to read. A lost connection or a bug is a failure of the chat, so it is rethrown.
      if (caughtError instanceof RefusedError || caughtError instanceof UploadCancelledError) {
        return caughtError.message;
      }

      throw caughtError;
    }
  }

  /** The file's bytes, or the reason it cannot be staged. */
  async #read(params: { file: string; maxBytes: number }): Promise<Uint8Array | string> {
    try {
      const read = await readBoundedFile(params);

      return read.kind === 'read' ? read.bytes : read.reason;
    } catch (caughtError) {
      return isMissingPath(caughtError) ? 'no such file' : 'cannot be read';
    }
  }
}
