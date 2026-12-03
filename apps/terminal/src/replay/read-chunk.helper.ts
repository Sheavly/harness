import { createReadStream } from 'node:fs';
import { once } from 'node:events';

/**
 * Up to `length` bytes of `file` from `position`, none at its end: the file is opened for this read
 * and closed, descriptor and all, before it returns. Throws what the open or the read throws (a file
 * that is not there, no descriptor left).
 */
export async function readChunk(params: {
  file: string;
  position: number;
  length: number;
}): Promise<Buffer> {
  const { file, position, length } = params;
  const stream = createReadStream(file, {
    start: position,
    end: position + length - 1,
    highWaterMark: length,
  });
  const parts: Buffer[] = [];

  try {
    for await (const part of stream) {
      if (Buffer.isBuffer(part)) parts.push(part);
    }
  } finally {
    stream.destroy();
    // The descriptor is closed with the stream, a turn after it ends: wait for that.
    if (!stream.closed) await once(stream, 'close');
  }

  return Buffer.concat(parts);
}
