import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { DefinitionError } from '@sheavly/core/errors/definition.errors';
import { AttachmentTypesError } from '../errors/attachment-types.errors.js';

/**
 * The attachment types of one backend run: the core's image type, then the types the activated
 * extensions contributed, in activation order. It is built once per harness (extensions are per
 * harness), and every conversation of the run shares it.
 *
 * The extension host already refuses two extensions that name one type or take one media type. What
 * is left for the registry is a contributed type that takes a media type of the core's (an
 * extension cannot replace how images are read) or is malformed: the owner is the extension named
 * by the type's own `<extension>.<name>`, and the error says it.
 *
 * @throws AttachmentTypesError naming the extension whose type was refused.
 */
export function runAttachmentTypes(contributed: readonly AttachmentType[]): AttachmentTypes {
  try {
    return new AttachmentTypes([imageAttachmentType(), ...contributed]);
  } catch (caughtError) {
    if (!(caughtError instanceof DefinitionError)) throw caughtError;

    throw new AttachmentTypesError({
      extension: caughtError.defined.split('.')[0] ?? caughtError.defined,
      message: caughtError.message,
      cause: caughtError,
    });
  }
}
