import { nameAt, viewOf } from './image-bytes.utils.js';
import type { PictureSize } from './images.types.js';

/** A PNG's first chunk is its header, `IHDR`, whose first eight bytes are the width and the height. */
function pngSize(bytes: Uint8Array): PictureSize | undefined {
  if (bytes.byteLength < 24 || nameAt({ bytes, at: 12 }) !== 'IHDR') return undefined;

  const view = viewOf(bytes);

  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** A WebP's first chunk says how it is coded (lossy, lossless or extended) and where its size is. */
function webpSize(bytes: Uint8Array): PictureSize | undefined {
  const length = bytes.byteLength;
  const chunk = length < 20 ? '' : nameAt({ bytes, at: 12 });
  const view = viewOf(bytes);

  if (chunk === 'VP8 ' && length >= 30) {
    return {
      width: view.getUint16(26, true) & 0x3f_ff,
      height: view.getUint16(28, true) & 0x3f_ff,
    };
  }

  if (chunk === 'VP8L' && length >= 25) {
    // Fourteen bits of width less one, then fourteen of height less one, after one signature byte.
    const bits = view.getUint32(21, true);

    return { width: (bits & 0x3f_ff) + 1, height: ((bits >>> 14) & 0x3f_ff) + 1 };
  }

  if (chunk === 'VP8X' && length >= 30) {
    const at24 = (at: number) => view.getUint16(at, true) | (view.getUint8(at + 2) << 16);

    return { width: at24(24) + 1, height: at24(27) + 1 };
  }

  return undefined;
}

/** The markers that start a frame and so carry the size: SOF0 to SOF15 but the three that are not frames. */
const isStartOfFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** A JPEG is a run of segments; the size is in the frame segment, which comes before the scan data. */
function jpegSize(bytes: Uint8Array): PictureSize | undefined {
  const view = viewOf(bytes);
  let at = 2;

  while (at + 8 < bytes.byteLength) {
    const marker = view.getUint8(at + 1);

    if (view.getUint8(at) !== 0xff) return undefined;

    if (marker === 0xff) {
      at += 1;
    } else if (isStartOfFrame(marker)) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    } else if (marker === 0xda || marker === 0xd9) {
      return undefined;
    } else {
      at += 2 + view.getUint16(at + 2);
    }
  }

  return undefined;
}

/**
 * The size a PNG, JPEG or WebP says it has, read from its own header and never from the claim of
 * the stream that carried it, or nothing when the header cannot be read. The caller has already
 * found which kind the bytes are by their first bytes. A size is a claim of the file too, and a
 * small file can claim a huge picture: it is what the page bounds before a decoder is asked.
 */
export function pictureSizeOf(params: {
  bytes: Uint8Array;
  mediaType: string;
}): PictureSize | undefined {
  const { bytes, mediaType } = params;

  if (mediaType === 'image/png') return pngSize(bytes);

  if (mediaType === 'image/webp') return webpSize(bytes);

  return mediaType === 'image/jpeg' ? jpegSize(bytes) : undefined;
}
