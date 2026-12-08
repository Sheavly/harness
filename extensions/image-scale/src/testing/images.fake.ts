import sharp, { type Sharp } from 'sharp';
import type { FakeFormat } from './images-fake.types.js';

/** `image` written in `format`. */
async function encode(params: { image: Sharp; format: FakeFormat }): Promise<Buffer> {
  const { image, format } = params;

  if (format === 'jpeg') return image.jpeg().toBuffer();

  if (format === 'webp') return image.webp().toBuffer();

  return image.png().toBuffer();
}

/**
 * Test-only: a real image `width` by `height` in `format`, with horizontal bands so a tile cut from
 * it differs from the next. Small in bytes (flat colour), large in pixels.
 */
export async function realImage(params: {
  width: number;
  height: number;
  format?: FakeFormat;
}): Promise<Uint8Array> {
  const { width, height, format = 'png' } = params;
  const base = sharp({
    create: { width, height, channels: 3, background: { r: 240, g: 240, b: 240 } },
  });

  return new Uint8Array(await encode({ image: base, format }));
}

/** Test-only: the size `sharp` reads from `bytes`. */
export async function sizeOf(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const { width, height } = await sharp(bytes).metadata();

  return { width, height };
}

/**
 * Test-only: `bytes` of a PNG with its header rewritten to declare `width` by `height`, the data
 * unchanged: a file whose header lies about its size. The header size is not covered by a checksum
 * the decoder checks before it reads the size, so a reader that trusts the header is fooled.
 */
export function pngDeclaring(params: {
  bytes: Uint8Array;
  width: number;
  height: number;
}): Uint8Array {
  const copy = Uint8Array.from(params.bytes);
  const view = new DataView(copy.buffer);

  view.setUint32(16, params.width);
  view.setUint32(20, params.height);

  return copy;
}
