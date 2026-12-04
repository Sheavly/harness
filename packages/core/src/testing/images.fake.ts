const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The first bytes of an image of the given format and size: what a format check reads, and no more.
 * They are not decodable images.
 */
export function pngHeader(size: { width: number; height: number }): Buffer {
  const bytes = Buffer.alloc(33);

  Buffer.from(PNG_SIGNATURE).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(size.width, 16);
  bytes.writeUInt32BE(size.height, 20);

  return bytes;
}

export function gifHeader(size: { width: number; height: number }): Buffer {
  const bytes = Buffer.alloc(13);

  bytes.write('GIF89a', 0, 'latin1');
  bytes.writeUInt16LE(size.width, 6);
  bytes.writeUInt16LE(size.height, 8);

  return bytes;
}

/** A start of image, one application segment to walk past, then the frame header with the size. */
export function jpegHeader(size: { width: number; height: number }): Buffer {
  const bytes = Buffer.alloc(40);

  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  bytes.writeUInt16BE(size.height, 25);
  bytes.writeUInt16BE(size.width, 27);

  return bytes;
}

function webpFile(chunk: string): Buffer {
  const bytes = Buffer.alloc(40);

  bytes.write('RIFF', 0, 'latin1');
  bytes.write('WEBP', 8, 'latin1');
  bytes.write(chunk, 12, 'latin1');

  return bytes;
}

export function webpLossyHeader(size: { width: number; height: number }): Buffer {
  const bytes = webpFile('VP8 ');

  bytes.set([0x9d, 0x01, 0x2a], 23);
  bytes.writeUInt16LE(size.width, 26);
  bytes.writeUInt16LE(size.height, 28);

  return bytes;
}

export function webpLosslessHeader(size: { width: number; height: number }): Buffer {
  const bytes = webpFile('VP8L');

  bytes[20] = 0x2f;
  bytes.writeUInt32LE((size.width - 1) | ((size.height - 1) << 14), 21);

  return bytes;
}

export function webpExtendedHeader(size: { width: number; height: number }): Buffer {
  const bytes = webpFile('VP8X');

  bytes.writeUIntLE(size.width - 1, 24, 3);
  bytes.writeUIntLE(size.height - 1, 27, 3);

  return bytes;
}
