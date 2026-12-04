import { crc32, deflateRawSync } from 'node:zlib';
import type { TestZipEntry } from './xlsx-builder.types.js';

const FIXED_DATE = 0x21;
const DEFLATE = 8;

function record(fields: [size: 2 | 4, value: number][]): Buffer {
  const buffer = Buffer.alloc(fields.reduce((sum, [size]) => sum + size, 0));
  let at = 0;

  for (const [size, value] of fields) {
    if (size === 2) buffer.writeUInt16LE(value, at);
    else buffer.writeUInt32LE(value, at);

    at += size;
  }

  return buffer;
}

/** A zip with the parts in order, written the way an archiver does, plus what `entry` says to do differently. */
export function buildTestZip(entries: TestZipEntry[], comment = ''): Buffer {
  const chunks: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const data = Buffer.from(entry.data);
    const stored = entry.method === 'stored';
    const packed = entry.packed ?? (stored ? data : deflateRawSync(data));
    const flags = entry.flags ?? 0;
    const method = stored ? 0 : DEFLATE;
    const compressed = entry.declaredCompressed ?? packed.length;
    const uncompressed = entry.declaredUncompressed ?? data.length;
    const name = Buffer.from(entry.name);
    const localName = Buffer.from(entry.localName ?? entry.name);
    // What the local header and the directory entry both say about the part.
    const shared: [size: 2 | 4, value: number][] = [
      [2, flags],
      [2, method],
      [2, 0],
      [2, FIXED_DATE],
      [4, crc32(data)],
      [4, compressed],
      [4, uncompressed],
    ];
    const local = record([[4, 0x04034b50], [2, 20], ...shared, [2, localName.length], [2, 0]]);
    const central = record([
      [4, 0x02014b50],
      [2, 20],
      [2, 20],
      ...shared,
      [2, name.length],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [4, 0],
      [4, offset],
    ]);

    directory.push(central, name);
    chunks.push(local, localName, packed);
    offset += local.length + localName.length + packed.length;
  }

  const directoryBytes = Buffer.concat(directory);
  const end = endRecord({
    entries: entries.length,
    size: directoryBytes.length,
    offset,
    comment: Buffer.from(comment),
  });

  return Buffer.concat([...chunks, directoryBytes, end]);
}

/** An end-of-directory record, with whatever counts, size and offset a test wants it to claim. */
function endRecord(params: {
  entries: number;
  size: number;
  offset: number;
  comment?: Buffer;
  disk?: number;
}): Buffer {
  const { entries, size, offset, comment = Buffer.alloc(0), disk = 0 } = params;

  return Buffer.concat([
    record([
      [4, 0x06054b50],
      [2, disk],
      [2, 0],
      [2, entries],
      [2, entries],
      [4, size],
      [4, offset],
      [2, comment.length],
    ]),
    comment,
  ]);
}

/** The zip `file` with its end record replaced: the same parts and directory, a different claim about them. */
export function withEndRecord(params: {
  file: Buffer;
  entries: number;
  size?: number;
  offset?: number;
  disk?: number;
}): Buffer {
  const { file, entries, disk = 0 } = params;
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const size = params.size ?? file.readUInt32LE(end + 12);
  const offset = params.offset ?? file.readUInt32LE(end + 16);

  return Buffer.concat([file.subarray(0, end), endRecord({ entries, size, offset, disk })]);
}
