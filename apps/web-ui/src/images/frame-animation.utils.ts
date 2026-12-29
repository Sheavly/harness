import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';
import {
  PNG_ANIMATION_CHUNKS,
  WEBP_ANIMATION_CHUNKS,
  WEBP_ANIMATION_FLAG,
} from './images.constants.js';
import { nameAt, viewOf } from './image-bytes.utils.js';

/** A PNG is a signature and then chunks of a length, a name, data and a checksum, to `IEND`; the walk never leaves the bytes. */
function pngIsAnimated(bytes: Uint8Array): boolean {
  const view = viewOf(bytes);
  let at = 8;

  while (at + 12 <= bytes.byteLength) {
    const name = nameAt({ bytes, at: at + 4 });

    if (PNG_ANIMATION_CHUNKS.includes(name)) return true;

    if (name === 'IEND') return false;

    // 4 length, 4 name, the data, 4 checksum.
    at += 12 + view.getUint32(at);
  }

  return false;
}

/** A WebP is `RIFF`, a size and `WEBP`, then chunks of a name, a little-endian size and data padded to an even length. */
function webpIsAnimated(bytes: Uint8Array): boolean {
  const view = viewOf(bytes);
  let at = 12;

  while (at + 8 <= bytes.byteLength) {
    const name = nameAt({ bytes, at });

    if (WEBP_ANIMATION_CHUNKS.includes(name)) return true;

    // The extended header's flags are the first byte of its data.
    const flagged =
      name === 'VP8X' &&
      at + 9 <= bytes.byteLength &&
      (view.getUint8(at + 8) & WEBP_ANIMATION_FLAG) !== 0;

    if (flagged) return true;

    const size = view.getUint32(at + 4, true);

    at += 8 + size + (size % 2);
  }

  return false;
}

/**
 * Whether a PNG or WebP frame is an animation: a live frame is one still picture, replaced by the
 * next, so an image that moves by itself (a stream could use one to show what the user cannot stop
 * or to flash) is not drawn. The walk reads chunk names and sizes only, bounded by the bytes it was
 * given, and a file it cannot walk to the end is not called animated here: the decoder's check
 * (`checkImage`) and the size read (`pictureSizeOf`) are what refuse a file that is not a picture.
 */
export function frameIsAnimated(frame: Pick<MediaFrame, 'bytes' | 'mediaType'>): boolean {
  if (frame.mediaType === 'image/png') return pngIsAnimated(frame.bytes);

  return frame.mediaType === 'image/webp' ? webpIsAnimated(frame.bytes) : false;
}
