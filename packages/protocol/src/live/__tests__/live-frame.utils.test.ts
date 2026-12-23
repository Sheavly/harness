import { describe, expect, it } from 'vitest';
import {
  LIVE_LENGTH_PREFIX_BYTES,
  MAX_LIVE_FRAME_BYTES,
  MAX_LIVE_HEADER_BYTES,
} from '../live.constants.js';
import type { LiveFrameHeader } from '../live.types.js';
import { encodeLiveFrame } from '../live-frame.utils.js';

const header: LiveFrameHeader = {
  stream: 'browser.page',
  seq: 7,
  mediaType: 'image/png',
  width: 2,
  height: 3,
  at: 99,
};

describe('encodeLiveFrame', () => {
  it('writes both lengths big-endian, the header as JSON and then the payload', () => {
    const bytes = Uint8Array.from([1, 2, 3]);
    const out = encodeLiveFrame({ header, bytes });
    const view = new DataView(out.buffer);
    const headerLength = view.getUint32(0, false);
    const json = new TextDecoder().decode(out.subarray(4, 4 + headerLength));

    expect(JSON.parse(json)).toEqual(header);
    expect(view.getUint32(4 + headerLength, false)).toBe(3);
    expect([...out.subarray(8 + headerLength)]).toEqual([1, 2, 3]);
    expect(out.byteLength).toBe(2 * LIVE_LENGTH_PREFIX_BYTES + headerLength + 3);
  });

  it('writes a payload of exactly the cap and refuses one byte more or none', () => {
    expect(
      encodeLiveFrame({ header, bytes: new Uint8Array(MAX_LIVE_FRAME_BYTES) }).byteLength,
    ).toBeGreaterThan(MAX_LIVE_FRAME_BYTES);
    expect(() =>
      encodeLiveFrame({ header, bytes: new Uint8Array(MAX_LIVE_FRAME_BYTES + 1) }),
    ).toThrow(RangeError);
    expect(() => encodeLiveFrame({ header, bytes: new Uint8Array(0) })).toThrow(RangeError);
  });

  it('refuses a header that is not valid, so a reader never meets one', () => {
    const hostile: unknown = { ...header, mediaType: 'image/gif' };

    expect(() =>
      encodeLiveFrame({ header: hostile as LiveFrameHeader, bytes: new Uint8Array(1) }),
    ).toThrow();
  });

  it('keeps every valid header under the header cap', () => {
    const widest: LiveFrameHeader = {
      ...header,
      stream: `${'a'.repeat(60)}.${'b'.repeat(60)}`,
      seq: Number.MAX_SAFE_INTEGER,
      at: Number.MAX_SAFE_INTEGER,
      width: 16_384,
      height: 16_384,
    };
    const out = encodeLiveFrame({ header: widest, bytes: new Uint8Array(1) });

    expect(new DataView(out.buffer).getUint32(0, false)).toBeLessThanOrEqual(MAX_LIVE_HEADER_BYTES);
  });
});
