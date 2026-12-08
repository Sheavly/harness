import { AttachmentError } from '../errors/attachment.errors.js';
import type { AttachmentType } from './attachment.types.js';
import { indexByMediaType } from './media-type-index.utils.js';

/**
 * The attachment types of a run, by the media types they take. Built once, from the core's own and
 * the ones extensions contribute, and read-only after that. Two types for one media type (or one
 * name) fail when it is built, naming both, so nothing shadows anything.
 */
export class AttachmentTypes {
  readonly #byMediaType: Map<string, AttachmentType>;

  /** @throws DefinitionError for a type with no media types, a malformed one, or a collision. */
  constructor(types: readonly AttachmentType[]) {
    this.#byMediaType = indexByMediaType({ items: types, definition: 'attachment type' });
  }

  /** The type that takes `mediaType`, or `undefined` when none does. */
  find(mediaType: string): AttachmentType | undefined {
    return this.#byMediaType.get(mediaType);
  }

  /**
   * The type that takes `mediaType`.
   *
   * @throws AttachmentError `unsupported_type`, naming the media types the run does take.
   */
  require(mediaType: string): AttachmentType {
    const type = this.find(mediaType);

    if (type) return type;

    throw new AttachmentError({
      reason: 'unsupported_type',
      message: `This run does not take ${mediaType} files. It takes: ${this.mediaTypes().join(', ')}.`,
    });
  }

  /** Every media type a type of this run takes, sorted. */
  mediaTypes(): string[] {
    return [...this.#byMediaType.keys()].sort();
  }
}
