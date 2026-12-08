import type { AttachmentFitter } from './attachment.types.js';
import { indexByMediaType } from './media-type-index.utils.js';

/**
 * The attachment fitters of a run, by the media types they take. Built once, from the ones
 * extensions contribute, and read-only after that. Two fitters for one media type (or one name)
 * fail when it is built, naming both, so nothing shadows anything.
 */
export class AttachmentFitters {
  readonly #byMediaType: Map<string, AttachmentFitter>;

  /** @throws DefinitionError for a fitter with no media types, a malformed one, or a collision. */
  constructor(fitters: readonly AttachmentFitter[]) {
    this.#byMediaType = indexByMediaType({ items: fitters, definition: 'attachment fitter' });
  }

  /** The fitter that takes `mediaType`, or `undefined` when none does. */
  find(mediaType: string): AttachmentFitter | undefined {
    return this.#byMediaType.get(mediaType);
  }
}
