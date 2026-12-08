import { IMAGE_HEADER_CHARS, MAX_IMAGE_DIMENSION } from './attachment.constants.js';
import type { ImageInfo } from './attachment.types.js';
import {
  GIF_SIGNATURES,
  JPEG_BARE_MARKERS,
  JPEG_END_MARKER,
  JPEG_FRAME_MARKERS,
  JPEG_MARKER_PREFIX,
  JPEG_MIN_FRAME_LENGTH,
  JPEG_SCAN_MARKER,
  JPEG_SIGNATURE,
  PNG_HEADER_CHUNK,
  PNG_HEADER_LENGTH,
  PNG_SIGNATURE,
  WEBP_EXTENDED_CHUNK,
  WEBP_FORM,
  WEBP_LOSSLESS_CHUNK,
  WEBP_LOSSLESS_DIMENSION_MASK,
  WEBP_LOSSLESS_HEIGHT_SHIFT,
  WEBP_LOSSLESS_SIGNATURE,
  WEBP_LOSSY_CHUNK,
  WEBP_LOSSY_DIMENSION_MASK,
  WEBP_LOSSY_START_CODE,
  WEBP_RIFF,
} from './image-formats.constants.js';

type Size = { width: number; height: number };

function startsWith(params: { bytes: Buffer; at: number; expected: readonly number[] }): boolean {
  const { bytes, at, expected } = params;

  return expected.every((byte, index) => bytes[at + index] === byte);
}

function textAt(params: { bytes: Buffer; at: number; length: number }): string {
  const { bytes, at, length } = params;

  return bytes.toString('latin1', at, at + length);
}

/** `undefined` for a size that is zero, or past what one side may state. */
function inRange(size: Size): Size | undefined {
  const fits = (side: number) => side >= 1 && side <= MAX_IMAGE_DIMENSION;

  return fits(size.width) && fits(size.height) ? size : undefined;
}

function pngSize(bytes: Buffer): Size | undefined {
  if (!startsWith({ bytes, at: 0, expected: PNG_SIGNATURE })) return undefined;

  // The header chunk comes first: its length (4), its name (4), then the width and the height.
  if (textAt({ bytes, at: 12, length: 4 }) !== PNG_HEADER_CHUNK || bytes.length < 24) {
    return undefined;
  }

  if (bytes.readUInt32BE(8) !== PNG_HEADER_LENGTH) return undefined;

  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gifSize(bytes: Buffer): Size | undefined {
  if (!GIF_SIGNATURES.includes(textAt({ bytes, at: 0, length: 6 })) || bytes.length < 10) {
    return undefined;
  }

  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

/** What one JPEG segment means for the walk to the frame header. */
type Segment = { kind: 'frame'; size: Size } | { kind: 'next'; offset: number } | { kind: 'none' };

function jpegSegment(params: { bytes: Buffer; offset: number }): Segment {
  const { bytes, offset } = params;
  const marker = bytes[offset + 1] ?? 0;

  if (bytes[offset] !== JPEG_MARKER_PREFIX) return { kind: 'none' };
  // Fill bytes may repeat the prefix before a marker.
  if (marker === JPEG_MARKER_PREFIX) return { kind: 'next', offset: offset + 1 };
  if (JPEG_BARE_MARKERS.includes(marker)) return { kind: 'next', offset: offset + 2 };
  if (marker === JPEG_END_MARKER || marker === JPEG_SCAN_MARKER) return { kind: 'none' };

  const length = bytes.readUInt16BE(offset + 2);

  if (JPEG_FRAME_MARKERS.includes(marker)) {
    // The segment must be long enough to hold the size it is read from, and the file the segment.
    if (length < JPEG_MIN_FRAME_LENGTH || offset + 9 > bytes.length) return { kind: 'none' };

    const size = { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };

    return { kind: 'frame', size };
  }

  return length < 2 ? { kind: 'none' } : { kind: 'next', offset: offset + 2 + length };
}

/**
 * Walks the segments up to the frame header, which holds the size. A bad length, a stray byte or
 * the end of the file before it is not a size.
 */
function jpegSize(bytes: Buffer): Size | undefined {
  if (!startsWith({ bytes, at: 0, expected: JPEG_SIGNATURE })) return undefined;

  let offset = JPEG_SIGNATURE.length;

  while (offset + 4 <= bytes.length) {
    const segment = jpegSegment({ bytes, offset });

    if (segment.kind === 'frame') return segment.size;
    if (segment.kind === 'none') return undefined;

    offset = segment.offset;
  }

  return undefined;
}

function webpSize(bytes: Buffer): Size | undefined {
  if (textAt({ bytes, at: 0, length: 4 }) !== WEBP_RIFF || bytes.length < 30) return undefined;
  if (textAt({ bytes, at: 8, length: 4 }) !== WEBP_FORM) return undefined;

  const chunk = textAt({ bytes, at: 12, length: 4 });

  if (chunk === WEBP_LOSSY_CHUNK) {
    if (!startsWith({ bytes, at: 23, expected: WEBP_LOSSY_START_CODE })) return undefined;

    return {
      width: bytes.readUInt16LE(26) & WEBP_LOSSY_DIMENSION_MASK,
      height: bytes.readUInt16LE(28) & WEBP_LOSSY_DIMENSION_MASK,
    };
  }

  if (chunk === WEBP_LOSSLESS_CHUNK) {
    if (bytes[20] !== WEBP_LOSSLESS_SIGNATURE) return undefined;

    const packed = bytes.readUInt32LE(21);

    return {
      width: (packed & WEBP_LOSSLESS_DIMENSION_MASK) + 1,
      height: ((packed >>> WEBP_LOSSLESS_HEIGHT_SHIFT) & WEBP_LOSSLESS_DIMENSION_MASK) + 1,
    };
  }

  if (chunk === WEBP_EXTENDED_CHUNK) {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }

  return undefined;
}

/**
 * What the bytes say they are, like `inspectImage`, but for any size the header states, however
 * large: for a caller with a limit of its own (a model API's) to compare against. `undefined` for
 * anything that is not one of the four formats, a header cut short, or a side of zero.
 */
export function readImageHeader(bytes: Uint8Array): ImageInfo | undefined {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const formats = [
    { mediaType: 'image/png', size: pngSize },
    { mediaType: 'image/jpeg', size: jpegSize },
    { mediaType: 'image/gif', size: gifSize },
    { mediaType: 'image/webp', size: webpSize },
  ] as const;

  for (const { mediaType, size } of formats) {
    const found = size(buffer);

    if (found && found.width >= 1 && found.height >= 1) return { mediaType, ...found };
  }

  return undefined;
}

/** `readImageHeader` for base64 data, decoded only as far as a header can reach. */
function readBase64ImageHeader(data: string): ImageInfo | undefined {
  return readImageHeader(Buffer.from(data.slice(0, IMAGE_HEADER_CHARS), 'base64'));
}

/**
 * Whether base64 image data states a side over `maxSide` in its own header. An image whose header
 * cannot be read is not past it: the API decides about what this cannot tell.
 */
export function pastImageSide(params: { data: string; maxSide: number }): boolean {
  const info = readBase64ImageHeader(params.data);

  return info !== undefined && Math.max(info.width, info.height) > params.maxSide;
}

/**
 * What the bytes say they are: a PNG, JPEG, GIF or WebP, and its size in pixels, read from the
 * file's own header. `undefined` for anything else, or a header that is cut short or states no
 * usable size (a side of zero, or past `MAX_IMAGE_DIMENSION`). It never trusts a name or a
 * declared type, and never decodes the image.
 */
export function inspectImage(bytes: Uint8Array): ImageInfo | undefined {
  const info = readImageHeader(bytes);

  return info && inRange(info) ? info : undefined;
}
