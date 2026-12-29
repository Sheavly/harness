import { describe, expect, it } from 'vitest';
import { jpegOfSize, pngOfSize, webpOfSize } from '../../testing/frame-bytes.fake.js';
import { pictureSizeOf } from '../frame-dimensions.utils.js';

describe('the size a picture says it has is read from its own header', () => {
  it.each([
    ['a PNG', pngOfSize({ width: 1280, height: 800 }), 'image/png'],
    ['a JPEG', jpegOfSize({ width: 1280, height: 800 }), 'image/jpeg'],
    ['a lossy WebP', webpOfSize({ coding: 'lossy', width: 1280, height: 800 }), 'image/webp'],
    ['a lossless WebP', webpOfSize({ coding: 'lossless', width: 1280, height: 800 }), 'image/webp'],
    [
      'an extended WebP',
      webpOfSize({ coding: 'extended', width: 1280, height: 800 }),
      'image/webp',
    ],
  ])('reads %s', (_name, bytes, mediaType) => {
    expect(pictureSizeOf({ bytes, mediaType })).toEqual({ width: 1280, height: 800 });
  });

  it('reads the large sizes a header can hold, a PNG of 4 billion pixels across included', () => {
    expect(
      pictureSizeOf({
        bytes: pngOfSize({ width: 4_000_000_000, height: 2 }),
        mediaType: 'image/png',
      }),
    ).toEqual({
      width: 4_000_000_000,
      height: 2,
    });
    expect(
      pictureSizeOf({
        bytes: webpOfSize({ coding: 'lossless', width: 16_384, height: 16_384 }),
        mediaType: 'image/webp',
      }),
    ).toEqual({ width: 16_384, height: 16_384 });
  });

  it.each([
    ['a PNG cut short', pngOfSize({ width: 1, height: 1 }).subarray(0, 20), 'image/png'],
    ['a PNG whose first chunk is not its header', new Uint8Array(40), 'image/png'],
    [
      'a WebP cut short',
      webpOfSize({ coding: 'lossy', width: 1, height: 1 }).subarray(0, 20),
      'image/webp',
    ],
    [
      'a WebP of a coding it does not know',
      new Uint8Array([
        ...new TextEncoder().encode('RIFF....WEBPABCD'),
        ...new Array<number>(20).fill(0),
      ]),
      'image/webp',
    ],
    [
      'a JPEG with no frame before its scan',
      new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]),
      'image/jpeg',
    ],
    [
      'a JPEG that is not made of segments',
      new Uint8Array([0xff, 0xd8, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
      'image/jpeg',
    ],
    ['a type it does not read', pngOfSize({ width: 1, height: 1 }), 'image/gif'],
  ])('reads nothing from %s', (_name, bytes, mediaType) => {
    expect(pictureSizeOf({ bytes, mediaType })).toBeUndefined();
  });
});
