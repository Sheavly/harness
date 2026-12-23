import {
  JPEG_SIGNATURE,
  PNG_SIGNATURE,
  RIFF_FORM_OFFSET,
  RIFF_SIGNATURE,
  WEBP_FORM,
} from './live.constants.js';
import type { LiveMediaType } from './live.types.js';

/** Whether `bytes` holds `signature` from `offset`. */
function hasBytesAt(params: {
  bytes: Uint8Array;
  signature: readonly number[];
  offset: number;
}): boolean {
  const { bytes, signature, offset } = params;

  return (
    bytes.byteLength >= offset + signature.length &&
    signature.every((byte, index) => bytes[offset + index] === byte)
  );
}

/** Whether `bytes` is a WebP file: `RIFF`, a size, then `WEBP`. */
function isWebp(bytes: Uint8Array): boolean {
  return (
    hasBytesAt({ bytes, signature: RIFF_SIGNATURE, offset: 0 }) &&
    hasBytesAt({ bytes, signature: WEBP_FORM, offset: RIFF_FORM_OFFSET })
  );
}

/**
 * Whether the first bytes of `bytes` are those of a file of `mediaType`: the PNG signature, the
 * JPEG start-of-image marker, `RIFF....WEBP`. A declared type is a claim and the bytes are checked
 * against it, so a type that disagrees with them is false. It reads the signature only, not that the
 * rest of the file is an image: whoever draws the frame decodes it as hostile input.
 */
export function hasMagicOf(params: { bytes: Uint8Array; mediaType: LiveMediaType }): boolean {
  const { bytes, mediaType } = params;

  if (mediaType === 'image/png') {
    return hasBytesAt({ bytes, signature: PNG_SIGNATURE, offset: 0 });
  }

  if (mediaType === 'image/jpeg') {
    return hasBytesAt({ bytes, signature: JPEG_SIGNATURE, offset: 0 });
  }

  return isWebp(bytes);
}
