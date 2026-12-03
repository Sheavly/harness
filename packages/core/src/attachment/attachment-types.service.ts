import { mediaTypeSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import { DefinitionError } from '../errors/definition.errors.js';
import { ATTACHMENT_TYPE_NAME_PATTERN } from './attachment.constants.js';
import type { AttachmentType } from './attachment.types.js';

/**
 * The attachment types of a run, by the media types they take. Built once, from the core's own and
 * the ones extensions contribute, and read-only after that. Two types for one media type (or one
 * name) fail when it is built, naming both, so nothing shadows anything.
 */
export class AttachmentTypes {
  readonly #byMediaType = new Map<string, AttachmentType>();

  /** @throws DefinitionError for a type with no media types, a malformed one, or a collision. */
  constructor(types: readonly AttachmentType[]) {
    const names = new Set<string>();

    for (const type of types) {
      const problem = names.has(type.name)
        ? 'another type has the same name'
        : this.#nameProblem(type.name);

      if (problem) {
        throw new DefinitionError({ definition: 'attachment type', defined: type.name, problem });
      }

      names.add(type.name);
      this.#add(type);
    }
  }

  /** Why `name` is not a type name (`<owner>.<name>`, lowercase), or `undefined` when it is. */
  #nameProblem(name: string): string | undefined {
    return ATTACHMENT_TYPE_NAME_PATTERN.test(name)
      ? undefined
      : 'its name must be <owner>.<name>, lowercase letters, digits and hyphens';
  }

  #add(type: AttachmentType): void {
    if (type.mediaTypes.length === 0) {
      throw new DefinitionError({
        definition: 'attachment type',
        defined: type.name,
        problem: 'it takes no media types',
      });
    }

    for (const mediaType of type.mediaTypes) {
      const problem = this.#problemWith(mediaType);

      if (problem) {
        throw new DefinitionError({ definition: 'attachment type', defined: type.name, problem });
      }

      this.#byMediaType.set(mediaType, type);
    }
  }

  /** Why `mediaType` cannot be taken by another type, or `undefined` when it can. */
  #problemWith(mediaType: string): string | undefined {
    const taken = this.#byMediaType.get(mediaType);

    if (taken) return `${mediaType} is already taken by ${taken.name}`;

    if (!mediaTypeSchema.safeParse(mediaType).success) {
      return `${mediaType} is not a media type (lowercase type/subtype)`;
    }

    return undefined;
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
