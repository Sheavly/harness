import {
  LIVE_MEDIA_TYPES,
  MAX_LIVE_DIMENSION,
  MAX_LIVE_FRAME_BYTES,
} from '@sheavly/protocol/live/live.constants';
import { ExtensionLiveError } from '../errors/live.errors.js';
import { LIVE_PUSH_FIELD_NAMES } from './live.constants.js';
import type { CheckedFrame, LiveMediaType, LiveProblem } from './live.types.js';
import { copiedFrameBytes } from './live-bytes-copy.utils.js';
import { hasMagicOf } from './live-magic.utils.js';

/** What the author passed to `push`, read once: the four members, none yet trusted. */
type Taken = { bytes: unknown; mediaType: unknown; width: unknown; height: unknown };

/** The four members of `record`, each read once. */
function membersOf(record: Record<string, unknown>): Taken {
  return {
    bytes: record.bytes,
    mediaType: record.mediaType,
    width: record.width,
    height: record.height,
  };
}

/**
 * Reads the author's object ONCE, so a getter or a proxy cannot answer one thing to the check and
 * another to the copy: what is read here is all the rest looks at. A value that is not an object is
 * `unreadable`, and so is an object whose member throws (refused with the error as its `cause`);
 * a member the host does not take is `unknown_field`.
 */
function takenOnce(params: { authored: unknown; extension: string }): Taken | LiveProblem {
  const { authored, extension } = params;

  if (typeof authored !== 'object' || authored === null) return 'unreadable';

  try {
    if (Object.keys(authored).some((name) => !LIVE_PUSH_FIELD_NAMES.includes(name))) {
      return 'unknown_field';
    }

    return membersOf({ ...authored });
  } catch (caughtError) {
    throw new ExtensionLiveError({
      extension,
      failure: 'invalid-frame',
      problem: 'unreadable',
      cause: caughtError,
    });
  }
}

/** Whether `value` is a whole number of pixels the wire can carry. */
function isDimension(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_LIVE_DIMENSION
  );
}

/** Whether `value` is one of the media types a frame may carry. */
function isLiveMediaType(value: unknown): value is LiveMediaType {
  return LIVE_MEDIA_TYPES.some((type) => type === value);
}

/** The problem with the bytes against the claimed type, if there is one. */
function problemOfBytes(params: {
  bytes: Uint8Array;
  mediaType: LiveMediaType;
}): LiveProblem | undefined {
  const { bytes, mediaType } = params;
  const length = bytes.byteLength;

  if (length === 0) return 'empty';

  if (length > MAX_LIVE_FRAME_BYTES) return 'too_large';

  return hasMagicOf({ bytes, mediaType }) ? undefined : 'media_mismatch';
}

/**
 * Checks what an author passed to `push`: only the four members, a media type from the allow-list,
 * bytes of 1 byte to 2 MiB whose first bytes agree with it, and whole pixel sizes within the wire's
 * bounds. COPY FIRST, CHECK THE COPY, SEND THE COPY: the bytes are read once into a fresh
 * `Uint8Array` (`copiedFrameBytes`), and the size, the signature and the type are judged on that
 * copy and its own length, so what is checked is exactly what is forwarded. A frame over the cap
 * is refused before it is copied. Throws an `ExtensionLiveError` when the object or its buffer
 * cannot be read at all.
 */
export function checkedFrame(params: { authored: unknown; extension: string }): CheckedFrame {
  const taken = takenOnce(params);

  if (typeof taken === 'string') return { ok: false, problem: taken };

  const { mediaType, width, height } = taken;

  if (!isLiveMediaType(mediaType)) return { ok: false, problem: 'media_type' };

  const copied = copiedFrameBytes({ value: taken.bytes, extension: params.extension });

  if (typeof copied === 'string') return { ok: false, problem: copied };

  const bytes = copied;
  const problem = problemOfBytes({ bytes, mediaType });

  if (problem) return { ok: false, problem };

  if (!isDimension(width)) return { ok: false, problem: 'bad_width' };

  if (!isDimension(height)) return { ok: false, problem: 'bad_height' };

  return { ok: true, value: { bytes, mediaType, width, height } };
}
