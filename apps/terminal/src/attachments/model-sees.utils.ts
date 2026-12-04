import { isCoreMediaType } from '@sheavly/core/attachment/attachment.utils';
import type { StagedFile } from './attachments.types.js';

/**
 * The names of the staged images the model cannot see, from the `native` its details list. Only
 * the core's own kind (an image) is named: a file with a text form (a PDF, a sheet, text) is read
 * by the model as text. A server that does not report `native` (`undefined`) is unknown, and read
 * as seeing everything: nothing is warned that is not known.
 */
export function unseenImageNames(params: {
  files: readonly StagedFile[];
  native: readonly string[] | undefined;
}): string[] {
  const { files, native } = params;

  if (native === undefined) return [];

  return files
    .filter(({ label }) => isCoreMediaType(label.mediaType) && !native.includes(label.mediaType))
    .map(({ label }) => label.name);
}
