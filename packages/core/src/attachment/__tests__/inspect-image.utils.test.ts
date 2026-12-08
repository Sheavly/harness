import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_DIMENSION } from '../attachment.constants.js';
import { PNG_1X1_BASE64 } from '../../testing/images.constants.js';
import {
  gifHeader,
  jpegHeader,
  pngHeader,
  webpExtendedHeader,
  webpLosslessHeader,
  webpLossyHeader,
} from '../../testing/images.fake.js';
import { inspectImage, pastImageSide, readImageHeader } from '../inspect-image.utils.js';

const size = { width: 1280, height: 800 };

describe('readImageHeader', () => {
  it('states a size past the harness limit, for a caller comparing it to its own', () => {
    expect(readImageHeader(pngHeader({ width: 1_200, height: 9_000 }))).toEqual({
      mediaType: 'image/png',
      width: 1_200,
      height: 9_000,
    });
    expect(inspectImage(pngHeader({ width: 1_200, height: 9_000 }))).toBeUndefined();
  });

  it('reads the size of a large image from its header alone', () => {
    const tall = pngHeader({ width: 1_200, height: 9_000 });
    const data = Buffer.concat([tall, Buffer.alloc(2_000_000)]).toString('base64');

    expect(pastImageSide({ data, maxSide: 8_000 })).toBe(true);
  });

  it('says whether a side is past a limit, and not for a header it cannot read', () => {
    const data = (width: number, height: number) => pngHeader({ width, height }).toString('base64');

    expect(pastImageSide({ data: data(1_200, 9_000), maxSide: 8_000 })).toBe(true);
    expect(pastImageSide({ data: data(9_000, 1_200), maxSide: 8_000 })).toBe(true);
    expect(pastImageSide({ data: data(8_000, 8_000), maxSide: 8_000 })).toBe(false);
    expect(pastImageSide({ data: 'AAAA', maxSide: 8_000 })).toBe(false);
  });

  it('still refuses what is not an image, and a side of zero', () => {
    expect(readImageHeader(Buffer.from('<svg/>'))).toBeUndefined();
    expect(readImageHeader(pngHeader({ width: 0, height: 10 }))).toBeUndefined();
  });
});

describe('inspectImage', () => {
  it('reads the type and the size of a real image from its own bytes', () => {
    expect(inspectImage(Buffer.from(PNG_1X1_BASE64, 'base64'))).toEqual({
      mediaType: 'image/png',
      width: 1,
      height: 1,
    });
  });

  it.each([
    ['png', pngHeader(size), 'image/png'],
    ['gif', gifHeader(size), 'image/gif'],
    ['jpeg', jpegHeader(size), 'image/jpeg'],
    ['lossy webp', webpLossyHeader(size), 'image/webp'],
    ['lossless webp', webpLosslessHeader(size), 'image/webp'],
    ['extended webp', webpExtendedHeader(size), 'image/webp'],
  ] as const)('reads the size of a %s header', (_name, bytes, mediaType) => {
    expect(inspectImage(bytes)).toEqual({ mediaType, ...size });
  });

  it('is not fooled by a type it is told: it reads the bytes', () => {
    expect(inspectImage(jpegHeader(size))?.mediaType).not.toBe('image/png');
  });

  it('refuses what is not a supported image', () => {
    const notImages = [
      Buffer.alloc(0),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      Buffer.from('GIF89'),
      Buffer.alloc(64),
      Buffer.from('not an image at all, just text that is long enough to look like a header'),
    ];

    for (const bytes of notImages) {
      expect(inspectImage(bytes)).toBeUndefined();
    }
  });

  it('refuses a header that is cut short, or states no usable size', () => {
    expect(inspectImage(pngHeader(size).subarray(0, 20))).toBeUndefined();
    expect(inspectImage(jpegHeader(size).subarray(0, 22))).toBeUndefined();
    expect(inspectImage(pngHeader({ width: 0, height: 10 }))).toBeUndefined();
    expect(inspectImage(gifHeader({ width: 10, height: 0 }))).toBeUndefined();
    expect(inspectImage(pngHeader({ width: MAX_IMAGE_DIMENSION + 1, height: 10 }))).toBeUndefined();
  });

  it('refuses a side past 8000 pixels, the most a model API takes, in either direction', () => {
    expect(inspectImage(pngHeader({ width: 1_200, height: 8_001 }))).toBeUndefined();
    expect(inspectImage(pngHeader({ width: 8_001, height: 1_200 }))).toBeUndefined();
    expect(inspectImage(pngHeader({ width: 8_000, height: 8_000 }))).toMatchObject({
      width: 8_000,
    });
  });

  it('refuses a PNG whose header chunk is not 13 bytes, and a JPEG frame segment too short', () => {
    const png = pngHeader(size);
    const jpeg = jpegHeader(size);

    png.writeUInt32BE(12, 8);
    jpeg.writeUInt16BE(4, 22);

    expect(inspectImage(png)).toBeUndefined();
    expect(inspectImage(jpeg)).toBeUndefined();
  });

  it('reads a view into a larger buffer, not the whole buffer', () => {
    const padded = Buffer.concat([Buffer.alloc(16), pngHeader(size)]);

    expect(inspectImage(padded.subarray(16))).toEqual({ mediaType: 'image/png', ...size });
  });
});
