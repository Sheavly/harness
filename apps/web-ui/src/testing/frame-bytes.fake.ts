import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';

const encode = (text: string): number[] => Array.from(new TextEncoder().encode(text));
const be32 = (value: number): number[] => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const be16 = (value: number): number[] => [(value >>> 8) & 0xff, value & 0xff];
const le16 = (value: number): number[] => [value & 0xff, (value >>> 8) & 0xff];
const le32 = (value: number): number[] => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 24) & 0xff,
];
const le24 = (value: number): number[] => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
];

/** Pads with zeros to `length`: a file longer than its header, as a frame is. */
function padded(head: number[], length: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(length, head.length));

  bytes.set(head);

  return bytes;
}

/** Test-only: the beginning of a PNG whose header says `width` by `height`: no picture a decoder could draw. */
export function pngOfSize(params: { width: number; height: number; length?: number }): Uint8Array {
  const { width, height, length = 0 } = params;

  return padded(
    [
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      ...be32(13),
      ...encode('IHDR'),
      ...be32(width),
      ...be32(height),
    ],
    length,
  );
}

/** Test-only: the beginning of a JPEG with one application segment and then a frame segment of this size. */
export function jpegOfSize(params: { width: number; height: number; length?: number }): Uint8Array {
  const { width, height, length = 0 } = params;

  return padded(
    [
      0xff,
      0xd8,
      0xff,
      0xe0,
      ...be16(16),
      ...encode('JFIF'),
      ...new Array<number>(10).fill(0),
      0xff,
      0xc0,
      ...be16(17),
      8,
      ...be16(height),
      ...be16(width),
    ],
    length,
  );
}

/** Test-only: the beginning of a WebP of one of the three codings, whose header says `width` by `height`. */
export function webpOfSize(params: {
  coding: 'lossy' | 'lossless' | 'extended';
  width: number;
  height: number;
  length?: number;
}): Uint8Array {
  const { coding, width, height, length = 0 } = params;
  const riff = [...encode('RIFF'), ...be32(0), ...encode('WEBP')];

  if (coding === 'lossy') {
    return padded(
      [
        ...riff,
        ...encode('VP8 '),
        ...be32(0),
        0,
        0,
        0,
        0x9d,
        0x01,
        0x2a,
        ...le16(width),
        ...le16(height),
      ],
      length,
    );
  }

  if (coding === 'lossless') {
    const bits = (width - 1) | ((height - 1) << 14);

    return padded(
      [...riff, ...encode('VP8L'), ...be32(0), 0x2f, ...le16(bits & 0xffff), ...le16(bits >>> 16)],
      length,
    );
  }

  return padded(
    [...riff, ...encode('VP8X'), ...be32(0), 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)],
    length,
  );
}

/** One PNG chunk: its length, its name, its data and a checksum nobody checks. */
const pngChunk = (name: string, data: number[]): number[] => [
  ...be32(data.length),
  ...encode(name),
  ...data,
  0,
  0,
  0,
  0,
];

/**
 * Test-only: a whole PNG of `width` by `height` whose chunks, after the header, are `names` (each
 * with eight bytes of data), a stand-in for the picture's data and the end. `['acTL', 'fcTL']` is
 * how an animated PNG begins, and `['fdAT']` a later frame; `[]` is a still one.
 */
export function pngWithChunks(params: {
  width: number;
  height: number;
  names: string[];
}): Uint8Array {
  const { width, height, names } = params;

  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...names.flatMap((name) => pngChunk(name, new Array<number>(8).fill(0))),
    ...pngChunk('IDAT', [0]),
    ...pngChunk('IEND', []),
  ]);
}

/**
 * Test-only: a whole extended WebP of `width` by `height` with these `flags` in its header (`0x02`
 * is the animation bit) and then `names` as chunks of four bytes, such as `ANIM` and `ANMF`.
 */
export function webpWithChunks(params: {
  width: number;
  height: number;
  flags: number;
  names: string[];
}): Uint8Array {
  const { width, height, flags, names } = params;
  const chunks = [
    ...encode('VP8X'),
    ...le32(10),
    flags,
    0,
    0,
    0,
    ...le24(width - 1),
    ...le24(height - 1),
    ...names.flatMap((name) => [...encode(name), ...le32(4), 0, 0, 0, 0]),
  ];

  return Uint8Array.from([
    ...encode('RIFF'),
    ...le32(chunks.length + 4),
    ...encode('WEBP'),
    ...chunks,
  ]);
}

/** Test-only: a frame the runtime would have accepted, the newest of `seq`, of the given bytes. */
export function frameOf(params: {
  bytes: Uint8Array;
  mediaType?: MediaFrame['mediaType'];
  seq?: number;
}): MediaFrame {
  const { bytes, mediaType = 'image/png', seq = 1 } = params;

  return { stream: 'camera.main', seq, mediaType, width: 2, height: 2, at: seq, bytes };
}
