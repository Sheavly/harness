import type { FileKind } from './testing.types.js';

/** The bytes of a tiny file that begins the way each kind of file does: enough for the magic bytes, no picture. */
const BEGINNINGS = {
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46],
  gif87: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 1, 0, 1, 0],
  gif89: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0],
  webp: [0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  riffWave: [0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x41, 0x56, 0x45],
};

/** The bytes of a file of `kind`, padded with zeros to `length` when it is longer than its beginning. */
export function bytesOfKind(params: { kind: FileKind; length?: number }): Uint8Array {
  const { kind, length = 0 } = params;
  const bytes = new Uint8Array(Math.max(length, BEGINNINGS[kind].length));

  bytes.set(BEGINNINGS[kind]);

  return bytes;
}

/** An SVG document: what a browser would run script from, which the page never draws. */
export function svgBytes(): Uint8Array {
  return new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
}

/** An HTML page, the other file a lying media type may hide. */
export function htmlBytes(): Uint8Array {
  return new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
}
