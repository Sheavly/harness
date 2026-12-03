import type { AttachmentFacts, AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { AttachmentStore } from '../attachment/attachment.types.js';
import { AttachmentError } from '../errors/attachment.errors.js';

/** An attachment store in memory, for tests of its callers. It keeps what it is told, as a real one does. */
export class MemoryAttachments implements AttachmentStore {
  readonly #files = new Map<AttachmentRef, { stored: StoredAttachment; bytes: Uint8Array }>();

  /** The most files it keeps; the next `put` is refused as over quota. */
  constructor(private readonly limit = Number.POSITIVE_INFINITY) {}

  get size(): number {
    return this.#files.size;
  }

  /** Forgets one file, as deleting a conversation's attachments does. */
  forget(ref: AttachmentRef): void {
    this.#files.delete(ref);
  }

  async put(params: {
    bytes: Uint8Array;
    mediaType: string;
    name?: string | undefined;
    facts?: AttachmentFacts | undefined;
  }): Promise<StoredAttachment> {
    const { bytes, mediaType, name, facts } = params;

    if (this.#files.size >= this.limit) {
      throw new AttachmentError({
        reason: 'quota_exceeded',
        message: 'This conversation holds as many attachments as it may.',
      });
    }

    const stored: StoredAttachment = {
      attachment: attachmentRefSchema.parse(crypto.randomUUID()),
      mediaType,
      bytes: bytes.byteLength,
      ...(name !== undefined && { name }),
      ...(facts && { facts }),
    };

    this.#files.set(stored.attachment, { stored, bytes: Uint8Array.from(bytes) });

    return stored;
  }

  async info(ref: AttachmentRef): Promise<StoredAttachment> {
    return this.#found(ref).stored;
  }

  async read(ref: AttachmentRef): Promise<{ attachment: StoredAttachment; bytes: Uint8Array }> {
    const { stored, bytes } = this.#found(ref);

    return { attachment: stored, bytes };
  }

  #found(ref: AttachmentRef) {
    const found = this.#files.get(ref);

    if (!found) {
      throw new AttachmentError({
        reason: 'not_found',
        message: 'No such attachment in this conversation.',
      });
    }

    return found;
  }
}
