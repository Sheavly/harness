// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { bytesOfKind, htmlBytes, svgBytes } from '../../testing/image-bytes.fake.js';
import { checkImage } from '../image-check.utils.js';
import { MAX_IMAGE_BYTES } from '../images.constants.js';

describe('only a PNG, JPEG, GIF or WebP whose bytes begin the way its type does is an image', () => {
  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['gif87', 'image/gif'],
    ['gif89', 'image/gif'],
    ['webp', 'image/webp'],
  ] as const)(
    'accepts the bytes of a %s said to be %s, and types the blob itself',
    (kind, said) => {
      const checked = checkImage({ bytes: bytesOfKind({ kind }), mediaType: said });

      expect(checked.kind).toBe('ready');
      expect(checked.kind === 'ready' && checked.blob.type).toBe(said);
    },
  );

  it('types the blob with its own word, whatever case and parameters the server said', () => {
    const checked = checkImage({
      bytes: bytesOfKind({ kind: 'png' }),
      mediaType: ' IMAGE/PNG ; charset=utf-8',
    });

    expect(checked.kind === 'ready' && checked.blob.type).toBe('image/png');
  });

  it('copies the bytes: the blob holds what was checked, whatever the loader does after', async () => {
    const bytes = bytesOfKind({ kind: 'png' });
    const checked = checkImage({ bytes, mediaType: 'image/png' });

    bytes.fill(0);

    const held = checked.kind === 'ready' ? new Uint8Array(await checked.blob.arrayBuffer()) : [];

    expect(held[0]).toBe(0x89);
  });

  it.each([
    ['an SVG said to be one', svgBytes(), 'image/svg+xml', 'unsupported_type'],
    ['an SVG said to be a PNG', svgBytes(), 'image/png', 'type_mismatch'],
    ['an HTML page said to be one', htmlBytes(), 'text/html', 'unsupported_type'],
    ['an HTML page said to be a PNG', htmlBytes(), 'image/png', 'type_mismatch'],
    ['a PNG said to be a JPEG', bytesOfKind({ kind: 'png' }), 'image/jpeg', 'type_mismatch'],
    ['a PNG with no type', bytesOfKind({ kind: 'png' }), '', 'unsupported_type'],
    [
      'a PNG said to be a stream',
      bytesOfKind({ kind: 'png' }),
      'application/octet-stream',
      'unsupported_type',
    ],
    [
      'a RIFF file that is no WebP',
      bytesOfKind({ kind: 'riffWave' }),
      'image/webp',
      'type_mismatch',
    ],
    [
      'a type that only looks like one',
      bytesOfKind({ kind: 'png' }),
      'image/png-x',
      'unsupported_type',
    ],
    ['a JPEG said to be a jpg', bytesOfKind({ kind: 'jpeg' }), 'image/jpg', 'unsupported_type'],
  ])('refuses %s', (_name, bytes, mediaType, reason) => {
    expect(checkImage({ bytes, mediaType })).toEqual({ kind: 'refused', reason });
  });

  it('refuses an empty file, and a file one byte past eight MiB, and takes one of exactly eight', () => {
    expect(checkImage({ bytes: new Uint8Array(0), mediaType: 'image/png' })).toEqual({
      kind: 'refused',
      reason: 'empty',
    });
    expect(
      checkImage({
        bytes: bytesOfKind({ kind: 'png', length: MAX_IMAGE_BYTES + 1 }),
        mediaType: 'image/png',
      }),
    ).toEqual({ kind: 'refused', reason: 'too_big' });
    expect(
      checkImage({
        bytes: bytesOfKind({ kind: 'png', length: MAX_IMAGE_BYTES }),
        mediaType: 'image/png',
      }).kind,
    ).toBe('ready');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'image/png'],
    ['a number', 7],
    ['an object with no bytes', { mediaType: 'image/png' }],
    ['an object with no media type', { bytes: bytesOfKind({ kind: 'png' }) }],
    ['bytes that are no Uint8Array', { bytes: [0x89, 0x50], mediaType: 'image/png' }],
    ['a media type that is no string', { bytes: bytesOfKind({ kind: 'png' }), mediaType: 5 }],
    [
      'an array-like whose length can change',
      { bytes: { byteLength: 9, 0: 0x89, 1: 0x50, 2: 0x4e, 3: 0x47 }, mediaType: 'image/png' },
    ],
  ])('refuses %s as an answer that is no file', (_name, answer) => {
    expect(checkImage(answer)).toEqual({ kind: 'refused', reason: 'failed' });
  });

  it('refuses bytes in shared memory, which another thread may change after the check', () => {
    const shared = new Uint8Array(new SharedArrayBuffer(16));

    shared.set(bytesOfKind({ kind: 'png' }).subarray(0, 8));

    expect(checkImage({ bytes: shared, mediaType: 'image/png' })).toEqual({
      kind: 'refused',
      reason: 'failed',
    });
  });

  it('holds the bytes of the moment of the copy, whatever is done to the loader’s array later', async () => {
    const bytes = bytesOfKind({ kind: 'png' });
    const first = bytes[0];
    const checked = checkImage({ bytes, mediaType: 'image/png' });

    bytes.fill(7);

    const held = checked.kind === 'ready' ? new Uint8Array(await checked.blob.arrayBuffer()) : [];

    expect(held.length).toBe(bytes.length);
    expect(held[0]).toBe(first);
    expect(checked.kind === 'ready' && checked.blob.size).toBe(bytes.length);
  });

  it('reads the bytes of an answer once, and judges and builds the blob from that one copy', () => {
    const first = bytesOfKind({ kind: 'png' });
    const reads: number[] = [];
    const answer = {
      get bytes() {
        reads.push(reads.length);

        return reads.length === 1 ? first : new Uint8Array(0);
      },
      mediaType: 'image/png',
    };
    const checked = checkImage(answer);

    expect(reads).toHaveLength(1);
    expect(checked.kind === 'ready' && checked.blob.size).toBe(first.length);
  });

  it('refuses a file shorter than the signature of its type', () => {
    expect(checkImage({ bytes: new Uint8Array([0x89, 0x50]), mediaType: 'image/png' })).toEqual({
      kind: 'refused',
      reason: 'type_mismatch',
    });
  });
});
