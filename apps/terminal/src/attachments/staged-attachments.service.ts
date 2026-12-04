import path from 'node:path';
import { inlineAttachment } from '@sheavly/client/attachment/attachment-input.helper';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@sheavly/protocol/attachment/attachment.constants';
import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentNameSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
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

  /** Stages each of `paths` (relative to `cwd` unless absolute), in order; each has its outcome. */
  async stage(params: { cwd: string; paths: readonly string[] }): Promise<StageOutcome[]> {
    const outcomes: StageOutcome[] = [];

    for (const typed of params.paths) {
      outcomes.push(await this.#stageOne({ cwd: params.cwd, typed }));
    }

    return outcomes;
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

  async #stageOne(params: { cwd: string; typed: string }): Promise<StageOutcome> {
    const { cwd, typed } = params;
    const refused = (reason: string): StageOutcome => ({ kind: 'refused', path: typed, reason });
    const mediaType = mediaTypeOfFile(typed);
    const name = attachmentNameSchema.safeParse(path.basename(typed));

    if (mediaType === undefined) return refused(unknownExtensionReason(extensionOf(typed)));
    if (!name.success) return refused('its name is not a valid attachment name');

    // Checked before the read to refuse early, and again after it: another `stage` may have
    // staged files while this one read, and the check and the push below share no `await`.
    const early = this.#refusalFor({ name: name.data, bytes: 0 });

    if (early !== undefined) return refused(early);

    const read = await this.#read(path.resolve(cwd, typed));

    if (typeof read === 'string') return refused(read);

    const late = this.#refusalFor({ name: name.data, bytes: read.byteLength });

    if (late !== undefined) return refused(late);

    const file: StagedFile = {
      input: inlineAttachment({ bytes: read, mediaType, name: name.data }),
      label: { mediaType, name: name.data, bytes: read.byteLength },
    };

    this.#files.push(file);

    return { kind: 'staged', file };
  }

  /** Why a file called `name` of `bytes` cannot join the staged ones now, or none. */
  #refusalFor(params: { name: string; bytes: number }): string | undefined {
    const { name, bytes } = params;

    if (this.#files.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      return `a message takes at most ${String(MAX_ATTACHMENTS_PER_MESSAGE)} files`;
    }

    if (this.#files.some(({ label }) => label.name === name)) {
      return 'a file with that name is already staged; /detach it first';
    }

    const staged = this.#files.reduce((sum, { label }) => sum + label.bytes, 0);

    return staged + bytes > MAX_ATTACHMENT_TOTAL_BYTES
      ? `the staged files may hold ${String(MAX_ATTACHMENT_TOTAL_BYTES)} bytes together`
      : undefined;
  }

  /** The file's bytes, or the reason it cannot be staged. */
  async #read(file: string): Promise<Uint8Array | string> {
    try {
      const read = await readBoundedFile({ file, maxBytes: MAX_ATTACHMENT_FILE_BYTES });

      return read.kind === 'read' ? read.bytes : read.reason;
    } catch (caughtError) {
      return isMissingPath(caughtError) ? 'no such file' : 'cannot be read';
    }
  }
}
