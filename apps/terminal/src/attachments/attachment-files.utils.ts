import path from 'node:path';
import { MEDIA_TYPES_BY_EXTENSION } from './attachment-files.constants.js';

/** The extension of `file` as lowercase `.ext`, empty for none: how the table is keyed. */
export function extensionOf(file: string): string {
  return path.extname(file).toLowerCase();
}

/** The media type the extension of `file` stands for, or `undefined` for one the table lacks. */
export function mediaTypeOfFile(file: string): string | undefined {
  // An own-property lookup: a name like `x.constructor` must not find what the table inherits.
  const extension = extensionOf(file);

  return Object.hasOwn(MEDIA_TYPES_BY_EXTENSION, extension)
    ? MEDIA_TYPES_BY_EXTENSION[extension]
    : undefined;
}
