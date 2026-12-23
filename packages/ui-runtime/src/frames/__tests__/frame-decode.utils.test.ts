import { describe, expect, it } from 'vitest';
import { portFrame } from '../../testing/frame-builders.fake.js';
import { decodeFrame } from '../frame-decode.utils.js';

const stream = 'browser.page';
const decode = (frame: unknown) => decodeFrame({ frame, stream });

describe('decodeFrame', () => {
  it('keeps the header the contract parsed and an owned, frozen copy of the bytes', () => {
    const delivered = portFrame({ seq: 3 });
    const result = decode(delivered);

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    expect(result.frame).toMatchObject({
      stream,
      seq: 3,
      mediaType: 'image/png',
      width: 2,
      height: 2,
    });
    expect(Object.isFrozen(result.frame)).toBe(true);
    expect(result.frame.bytes).not.toBe(delivered.bytes);

    delivered.bytes.fill(0);

    expect(result.frame.bytes[0]).toBe(0x89);
  });

  it.each([
    ['nothing', undefined],
    ['a string', 'frame'],
    ['an array', []],
    ['an object with no header', { bytes: new Uint8Array(1) }],
  ])('refuses %s', (_name, frame) => {
    expect(decode(frame).ok).toBe(false);
  });

  it('refuses a header of another stream, an unknown media type and a field of its own', () => {
    const good = portFrame({ seq: 1 });

    expect(decode(portFrame({ seq: 1, stream: 'other.page' })).ok).toBe(false);
    expect(decode({ ...good, header: { ...good.header, mediaType: 'image/svg+xml' } }).ok).toBe(
      false,
    );
    expect(decode({ ...good, header: { ...good.header, extra: 1 } }).ok).toBe(false);
    expect(decode({ ...good, header: { ...good.header, width: 0 } }).ok).toBe(false);
    expect(decode({ ...good, header: { ...good.header, seq: -1 } }).ok).toBe(false);
  });

  it('refuses a payload that is not a Uint8Array, is empty or is over 2 MiB', () => {
    const { header } = portFrame({ seq: 1 });

    expect(decode({ header, bytes: [1, 2, 3] }).ok).toBe(false);
    expect(decode({ header, bytes: 'abc' }).ok).toBe(false);
    expect(decode({ header, bytes: new Uint16Array(4) }).ok).toBe(false);
    expect(decode({ header, bytes: new Uint8Array(0) }).ok).toBe(false);
    expect(decode({ header, bytes: new Uint8Array(2 * 1024 * 1024 + 1) }).ok).toBe(false);
    expect(decode({ header, bytes: new Uint8Array(2 * 1024 * 1024) }).ok).toBe(true);
  });

  it('judges the length the engine holds, not the one a subclass says', () => {
    const liar = (size: number) => {
      const bytes = new Uint8Array(size);

      Object.defineProperty(bytes, 'length', { value: 4 });

      return bytes;
    };
    const { header } = portFrame({ seq: 1 });
    const huge = liar(2 * 1024 * 1024 + 1);
    const small = liar(3);

    expect(decode({ header, bytes: huge }).ok).toBe(false);

    const result = decode({ header, bytes: small });

    expect(result.ok && result.frame.bytes.length).toBe(3);
  });

  it('reads the header and the payload of the frame once', () => {
    const good = portFrame({ seq: 1 });
    let reads = 0;
    const frame = {
      get header() {
        reads += 1;

        return reads === 1 ? good.header : { ...good.header, stream: 'other.page' };
      },
      bytes: good.bytes,
    };

    expect(decode(frame).ok).toBe(true);
    expect(reads).toBe(1);
  });

  it('says what a frame that throws while it is read threw, and never throws itself', () => {
    const boom = new Error('hostile');
    const frame = {
      get header(): never {
        throw boom;
      },
      bytes: new Uint8Array(1),
    };

    expect(decode(frame)).toEqual({ ok: false, unreadable: { thrown: boom } });
  });

  it('refuses a proxy that claims to be a Uint8Array, as unreadable', () => {
    const { header } = portFrame({ seq: 1 });
    const result = decode({ header, bytes: new Proxy(new Uint8Array(4), {}) });

    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.unreadable).toBeDefined();
  });
});
