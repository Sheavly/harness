import { AttachmentError } from '../errors/attachment.errors.js';
import {
  IMAGE_MEDIA_TYPES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
} from './attachment.constants.js';
import type { AttachmentType } from './attachment.types.js';
import { inspectImage } from './inspect-image.utils.js';

/**
 * The one attachment type the core has: images. Models see them natively, so the core reads the
 * bytes itself (the format and the size from the file's own header, never from a name or a
 * declared type) and keeps `width` and `height`. It has no text form: a model that cannot see
 * images is told one was there.
 */
export function imageAttachmentType(): AttachmentType {
  return {
    name: 'core.image',
    mediaTypes: IMAGE_MEDIA_TYPES,
    inspect(file) {
      const info = inspectImage(file.bytes);

      if (!info) {
        throw new AttachmentError({
          reason: 'invalid_attachment',
          message: `The data is not a PNG, JPEG, GIF or WebP image, or its size is not usable (at most ${MAX_IMAGE_DIMENSION} pixels a side and ${MAX_IMAGE_PIXELS} in all). Send the image file itself, not a link, a path or a description.`,
        });
      }

      if (info.mediaType !== file.mediaType) {
        throw new AttachmentError({
          reason: 'invalid_attachment',
          message: `The data is ${info.mediaType}, but it was given as ${file.mediaType}. Give the type the file really is.`,
        });
      }

      return { width: info.width, height: info.height };
    },
  };
}
