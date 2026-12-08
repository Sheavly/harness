import { IMAGE_SIGNATURES } from './clipboard.constants.js';

/**
 * The media type of the image `bytes` is, by its first bytes, or undefined when it is none of the
 * formats the chat sends (a screenshot tool may put a TIFF or a BMP on the clipboard).
 */
export function imageMediaTypeOf(bytes: Uint8Array): string | undefined {
  return IMAGE_SIGNATURES.find(({ parts }) =>
    parts.every(({ offset, bytes: expected }) =>
      expected.every((byte, index) => bytes[offset + index] === byte),
    ),
  )?.mediaType;
}
