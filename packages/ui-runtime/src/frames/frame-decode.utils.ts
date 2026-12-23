import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { liveFrameHeaderSchema } from '@sheavly/protocol/live/live.validator';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import type { DecodeResult } from './frames.types.js';

/**
 * The length of a typed array as the engine holds it, read through the intrinsic getter and not
 * through the object: a subclass or a Proxy cannot make the check see a length the copy does not
 * have. It throws for a value that is not a typed array, which `decodeFrame` reports.
 */
const typedArrayLength = Reflect.getOwnPropertyDescriptor(
  Reflect.getPrototypeOf(Uint8Array.prototype) ?? {},
  'length',
)?.get;

function intrinsicLength(bytes: Uint8Array): number {
  if (typedArrayLength === undefined) throw new TypeError('no typed array length');

  return Number(typedArrayLength.call(bytes));
}

function decode(params: { frame: unknown; stream: string }): DecodeResult {
  const { frame, stream } = params;

  if (!isRecord(frame)) return { ok: false };

  // Each member is read once, and everything after reads what was read: a getter that answers
  // differently the second time cannot show a check one thing and the draw another.
  const { header: rawHeader, bytes } = frame;
  const header = liveFrameHeaderSchema.safeParse(rawHeader);

  if (!header.success || header.data.stream !== stream) return { ok: false };

  if (!(bytes instanceof Uint8Array)) return { ok: false };

  const claimed = intrinsicLength(bytes);

  if (claimed < 1 || claimed > MAX_LIVE_FRAME_BYTES) return { ok: false };

  // `new Uint8Array(typedArray)` copies through the internal slots, so what is kept is owned and
  // its own length is the truth, checked again.
  const copy = new Uint8Array(bytes);

  if (copy.length < 1 || copy.length > MAX_LIVE_FRAME_BYTES) return { ok: false };

  return { ok: true, frame: Object.freeze({ ...header.data, bytes: copy }) };
}

/**
 * Reads one frame the port delivered, as untrusted: the header must be the contract's (its stream
 * the one asked for, a media type of the allow-list, sizes within the caps), the payload a real
 * `Uint8Array` of 1 byte to 2 MiB, and what is kept is a copy the runtime owns. The first bytes
 * are not checked against the media type here: that is the drawer's, since the runtime draws
 * nothing. A frame that throws while it is read is not a frame, and says what it threw in
 * `unreadable`, so it is reported and never thrown out. The result is frozen and shared by every
 * component that follows the stream.
 */
export function decodeFrame(params: { frame: unknown; stream: string }): DecodeResult {
  try {
    return decode(params);
  } catch (caughtError) {
    return { ok: false, unreadable: { thrown: caughtError } };
  }
}
