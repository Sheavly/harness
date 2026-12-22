import {
  LIVE_LENGTH_PREFIX_BYTES,
  MAX_LIVE_FRAME_BYTES,
  MAX_LIVE_HEADER_BYTES,
} from './live.constants.js';
import type { LiveFrameHeader } from './live.types.js';
import { liveFrameHeaderSchema } from './live.validator.js';

/**
 * One frame as it goes on the live wire: `[u32 headerLength][header JSON][u32 payloadLength][payload]`,
 * both lengths big-endian. The header is checked against its schema and both parts against their
 * caps BEFORE anything is written, so a writer can never send what a reader must refuse. The
 * payload's size is its own `byteLength` here, and the host that takes a frame from an extension
 * has judged its size, signature and type on its own copy first (`@sheavly/extension`), so what is
 * written is what was checked.
 *
 * @throws RangeError when the payload is empty or over `MAX_LIVE_FRAME_BYTES`, or the header is over
 * `MAX_LIVE_HEADER_BYTES` once serialized; a `ZodError` when the header is not a live frame header.
 */
export function encodeLiveFrame(params: {
  header: LiveFrameHeader;
  bytes: Uint8Array;
}): Uint8Array {
  const { bytes } = params;
  const header = new TextEncoder().encode(
    JSON.stringify(liveFrameHeaderSchema.parse(params.header)),
  );

  if (header.byteLength > MAX_LIVE_HEADER_BYTES) {
    throw new RangeError('A live frame header is over its cap');
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_LIVE_FRAME_BYTES) {
    throw new RangeError('A live frame payload is empty or over its cap');
  }

  const prefix = LIVE_LENGTH_PREFIX_BYTES;
  const out = new Uint8Array(prefix + header.byteLength + prefix + bytes.byteLength);
  const view = new DataView(out.buffer);

  view.setUint32(0, header.byteLength, false);
  out.set(header, prefix);
  view.setUint32(prefix + header.byteLength, bytes.byteLength, false);
  out.set(bytes, prefix + header.byteLength + prefix);

  return out;
}
