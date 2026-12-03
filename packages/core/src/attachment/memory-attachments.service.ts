import type { AttachmentFacts, AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { storedAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import type { AttachmentStore } from './attachment.types.js';

/** An attachment store in memory. It keeps what it is told, as a real one does. */
export class MemoryAttachments implements AttachmentStore {
  readonly #files = new Map<AttachmentRef, { stored: StoredAttachment; bytes: Uint8Array }>();

  #held = 0;
  #retired = false;

  /**
   * The most files and bytes it keeps; the next `put` past either is refused as over quota.
   * `failure` says whether storage is failing now (a full disk): a put then is `unavailable`,
   * with that error as its cause.
   */
  constructor(
    private readonly limit = Number.POSITIVE_INFINITY,
    private readonly byteLimit = Number.POSITIVE_INFINITY,
    private readonly failure: () => Error | undefined = () => undefined,
  ) {}

  get size(): number {
    return this.#files.size;
  }

  /** Forgets one file, as deleting a conversation's attachments does. */
  forget(ref: AttachmentRef): void {
    this.#held -= this.#files.get(ref)?.bytes.byteLength ?? 0;
    this.#files.delete(ref);
  }

  /** Forgets the file and frees its room; nothing happens for a reference it does not hold. */
  async delete(ref: AttachmentRef): Promise<void> {
    this.forget(ref);
  }

  async put(params: {
    bytes: Uint8Array;
    mediaType: string;
    name?: string | undefined;
    facts?: AttachmentFacts | undefined;
  }): Promise<StoredAttachment> {
    const { bytes, mediaType, name, facts } = params;

    if (this.#retired) {
      throw new AttachmentError({
        reason: 'unavailable',
        message: 'Attachments are unavailable: this conversation was deleted.',
      });
    }

    const failure = this.failure();

    if (failure) {
      throw new AttachmentError({
        reason: 'unavailable',
        message: 'The attachment is unavailable: storage failed. Attach the file again.',
        cause: failure,
      });
    }

    // The record a real store would write: what the protocol's schema refuses is refused here too.
    const parsed = storedAttachmentSchema.safeParse({
      attachment: crypto.randomUUID(),
      mediaType,
      bytes: bytes.byteLength,
      ...(name !== undefined && { name }),
      ...(facts && { facts }),
    });

    if (!parsed.success) {
      throw new AttachmentError({
        reason: 'invalid_attachment',
        message:
          'This file cannot be stored: it is empty or too large, or its details are not valid.',
      });
    }

    if (this.#files.size >= this.limit || this.#held + bytes.byteLength > this.byteLimit) {
      throw new AttachmentError({
        reason: 'quota_exceeded',
        message: 'This conversation holds as many attachments as it may.',
      });
    }

    const stored = parsed.data;

    this.#files.set(stored.attachment, { stored, bytes: Uint8Array.from(bytes) });
    this.#held += bytes.byteLength;

    return stored;
  }

  /**
   * Ends the store as deleting its conversation does: it forgets every file, a put is
   * `unavailable` and a read finds nothing.
   */
  retire(): void {
    this.#retired = true;
    this.#files.clear();
    this.#held = 0;
  }

  async info(ref: AttachmentRef): Promise<StoredAttachment> {
    return this.#found(ref).stored;
  }

  /** The bytes are a copy: changing them changes nothing stored. */
  async read(ref: AttachmentRef): Promise<{ attachment: StoredAttachment; bytes: Uint8Array }> {
    const { stored, bytes } = this.#found(ref);

    return { attachment: stored, bytes: Uint8Array.from(bytes) };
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
