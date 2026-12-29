import { LIVE_MEDIA_TYPES, MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';
import { frameIsAnimated } from './frame-animation.utils.js';
import { pictureSizeOf } from './frame-dimensions.utils.js';
import { checkImage } from './image-check.utils.js';
import { MAX_FRAME_PIXELS } from './images.constants.js';
import type { FrameCheck } from './images.types.js';

/**
 * Judges a live frame before a picture is made of it, again, though the runtime read it: the media
 * type must be exactly one of the stream's three (PNG, JPEG, WebP, so no GIF and no parameters),
 * the payload at most the stream's 2 MiB, its first bytes must be that type's, and the size its
 * own header says must be readable and at most `MAX_FRAME_PIXELS`, and a PNG or WebP that is an
 * animation is refused (a frame is one still picture). What the extension claims in the
 * frame's header is never used for the last: a small file can claim a huge picture. The blob is made
 * from a copy, with the type the page found in the bytes. It never throws.
 */
export function checkFrame(frame: MediaFrame): FrameCheck {
  const { bytes, mediaType } = frame;

  if (!LIVE_MEDIA_TYPES.some((allowed) => allowed === mediaType)) {
    return { kind: 'refused', reason: 'unsupported_type' };
  }

  if (bytes.byteLength > MAX_LIVE_FRAME_BYTES) return { kind: 'refused', reason: 'too_big' };

  const checked = checkImage({ bytes, mediaType });

  if (checked.kind === 'refused') return checked;

  if (frameIsAnimated({ bytes, mediaType })) return { kind: 'refused', reason: 'animated' };

  const size = pictureSizeOf({ bytes, mediaType });

  if (size === undefined || size.width < 1 || size.height < 1) {
    return { kind: 'refused', reason: 'unreadable_size' };
  }

  if (size.width * size.height > MAX_FRAME_PIXELS) {
    return { kind: 'refused', reason: 'too_many_pixels' };
  }

  return checked;
}
