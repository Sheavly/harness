import { describe, expect, it } from 'vitest';
import { imageMediaTypeOf } from '../image-type.utils.js';

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));

describe('imageMediaTypeOf', () => {
  it.each([
    ['PNG', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0), 'image/png'],
    ['JPEG', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16), 'image/jpeg'],
    ['GIF', ascii('GIF89a......'), 'image/gif'],
    ['WebP', ascii('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '), 'image/webp'],
  ])('knows a %s by its first bytes', (_, image, expected) => {
    expect(imageMediaTypeOf(image)).toBe(expected);
  });

  it.each([
    ['a TIFF', bytes(0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0)],
    ['a BMP', ascii('BM......')],
    ['a RIFF file that is not WebP (a WAV)', ascii('RIFF\u0000\u0000\u0000\u0000WAVEfmt ')],
    ['a PNG signature cut short', bytes(0x89, 0x50, 0x4e, 0x47)],
    ['text', ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['nothing', new Uint8Array()],
  ])('does not take %s for an image the chat sends', (_, other) => {
    expect(imageMediaTypeOf(other)).toBeUndefined();
  });
});
