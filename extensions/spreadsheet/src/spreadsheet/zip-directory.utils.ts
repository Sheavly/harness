// This file is part of what the worker thread runs: it imports siblings with their real `.ts` name
// (Node runs the source by stripping types and resolves no `.js` for a `.ts` file; the build
// rewrites them) and only types besides.
import {
  ZIP_CENTRAL_ENTRY_BYTES,
  ZIP_CENTRAL_ENTRY_SIGNATURE,
  ZIP_ENCRYPTED_FLAGS,
  ZIP_END_RECORD_BYTES,
  ZIP_END_SEARCH_BYTES,
  ZIP_END_SIGNATURE,
  ZIP_LOCAL_HEADER_BYTES,
  ZIP_LOCAL_HEADER_SIGNATURE,
  ZIP_MAX_ENTRIES,
  ZIP_MAX_ENTRY_BYTES,
  ZIP_MAX_NAME_BYTES,
  ZIP_MAX_RATIO,
  ZIP_MAX_TOTAL_BYTES,
  ZIP_MAX_UINT16,
  ZIP_MAX_UINT32,
  ZIP_METHOD_DEFLATE,
  ZIP_METHOD_STORED,
  ZIP_RATIO_FREE_BYTES,
} from './spreadsheet.constants.ts';
import type { ZipDirectory, ZipDirectoryRead, ZipEntry, ZipProblem } from './spreadsheet.types.ts';

function refused(problem: ZipProblem): ZipDirectoryRead {
  return { ok: false, problem };
}

/** Where the end record starts: the last signature whose comment length reaches exactly the end of the file. */
function findEndRecord(buffer: Buffer): number {
  const lowest = Math.max(0, buffer.length - ZIP_END_SEARCH_BYTES);

  for (let at = buffer.length - ZIP_END_RECORD_BYTES; at >= lowest; at -= 1) {
    if (
      buffer.readUInt32LE(at) === ZIP_END_SIGNATURE &&
      at + ZIP_END_RECORD_BYTES + buffer.readUInt16LE(at + 20) === buffer.length
    ) {
      return at;
    }
  }

  return -1;
}

/** Whether a name is a plain relative path inside the file: no `..`, no absolute or drive path, no backslash, no control character. */
function isPlainName(name: string): boolean {
  if (name.startsWith('/') || name.includes('\\') || /^[a-z]:/iu.test(name)) return false;

  if (name.split('/').includes('..')) return false;

  return !Array.from(name).some((character) => {
    const code = character.codePointAt(0) ?? 0;

    return code < 0x20 || code === 0x7f;
  });
}

/** What the end record says about the directory, or why the zip is refused. */
function directoryExtent(params: {
  buffer: Buffer;
  end: number;
}): { entries: number; offset: number; size: number } | ZipProblem {
  const { buffer, end } = params;
  const disk = buffer.readUInt16LE(end + 4);
  const directoryDisk = buffer.readUInt16LE(end + 6);
  const entriesOnDisk = buffer.readUInt16LE(end + 8);
  const entries = buffer.readUInt16LE(end + 10);
  const size = buffer.readUInt32LE(end + 12);
  const offset = buffer.readUInt32LE(end + 16);

  if (disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== entries) return 'unsupported';

  if (
    [entries === ZIP_MAX_UINT16, size === ZIP_MAX_UINT32, offset === ZIP_MAX_UINT32].includes(true)
  ) {
    return 'unsupported';
  }

  if (entries === 0) return 'damaged';

  if (entries > ZIP_MAX_ENTRIES) return 'unsafe';

  return offset + size > end ? 'damaged' : { entries, offset, size };
}

/** The central entry at `at`, with the local header it points at checked, or why the zip is refused. */
function readEntry(params: {
  buffer: Buffer;
  at: number;
  limit: number;
}): { entry: ZipEntry; next: number } | ZipProblem {
  const { buffer, at, limit } = params;

  if (at + ZIP_CENTRAL_ENTRY_BYTES > limit) return 'damaged';

  if (buffer.readUInt32LE(at) !== ZIP_CENTRAL_ENTRY_SIGNATURE) return 'damaged';

  const flags = buffer.readUInt16LE(at + 8);
  const method = buffer.readUInt16LE(at + 10);
  const compressedSize = buffer.readUInt32LE(at + 20);
  const uncompressedSize = buffer.readUInt32LE(at + 24);
  const nameLength = buffer.readUInt16LE(at + 28);
  const extraLength = buffer.readUInt16LE(at + 30);
  const commentLength = buffer.readUInt16LE(at + 32);
  const localOffset = buffer.readUInt32LE(at + 42);
  const next = at + ZIP_CENTRAL_ENTRY_BYTES + nameLength + extraLength + commentLength;

  if ((flags & ZIP_ENCRYPTED_FLAGS) !== 0) return 'encrypted';

  if (method !== ZIP_METHOD_STORED && method !== ZIP_METHOD_DEFLATE) return 'unsupported';

  if (compressedSize === ZIP_MAX_UINT32 || uncompressedSize === ZIP_MAX_UINT32) {
    return 'unsupported';
  }

  if (method === ZIP_METHOD_STORED && compressedSize !== uncompressedSize) return 'damaged';

  if (nameLength > ZIP_MAX_NAME_BYTES) return 'bad_name';

  if (next > limit) return 'damaged';

  const name = buffer.toString(
    'utf8',
    at + ZIP_CENTRAL_ENTRY_BYTES,
    at + ZIP_CENTRAL_ENTRY_BYTES + nameLength,
  );

  if (!isPlainName(name)) return 'bad_name';

  const local = localDataStart({ buffer, localOffset, name });

  if (typeof local === 'string') return local;

  const entry = { name, method, compressedSize, uncompressedSize, localOffset, dataOffset: local };

  return { entry, next };
}

/** Where the data of the part starts, after a local header that agrees with the directory on the name, or why not. */
function localDataStart(params: {
  buffer: Buffer;
  localOffset: number;
  name: string;
}): number | ZipProblem {
  const { buffer, localOffset, name } = params;

  if (localOffset + ZIP_LOCAL_HEADER_BYTES > buffer.length) return 'damaged';

  if (buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_HEADER_SIGNATURE) return 'damaged';

  const nameLength = buffer.readUInt16LE(localOffset + 26);
  const extraLength = buffer.readUInt16LE(localOffset + 28);
  const nameAt = localOffset + ZIP_LOCAL_HEADER_BYTES;
  const dataAt = nameAt + nameLength + extraLength;

  if (dataAt > buffer.length) return 'damaged';

  // A name the local header and the directory disagree on is how two readers are shown two files.
  return buffer.toString('utf8', nameAt, nameAt + nameLength) === name ? dataAt : 'bad_name';
}

/** What the directory's entries add up to, against the bounds a workbook never nears, and that no two overlap. */
function unsafeEntries(params: { entries: ZipEntry[]; dataEnd: number }): boolean {
  const { entries, dataEnd } = params;
  let total = 0;
  let previousEnd = 0;

  for (const entry of entries.toSorted((a, b) => a.localOffset - b.localOffset)) {
    const { compressedSize, uncompressedSize, localOffset, dataOffset } = entry;

    total += uncompressedSize;

    const tooBig = uncompressedSize > ZIP_MAX_ENTRY_BYTES || total > ZIP_MAX_TOTAL_BYTES;
    const outOfProportion =
      uncompressedSize > ZIP_RATIO_FREE_BYTES && uncompressedSize > ZIP_MAX_RATIO * compressedSize;
    const overlapping = localOffset < previousEnd || dataOffset + compressedSize > dataEnd;

    if (tooBig || outOfProportion || overlapping) return true;

    previousEnd = dataOffset + compressedSize;
  }

  return false;
}

/**
 * The directory of a zip, read without inflating anything: the end record, then every central
 * entry, each checked against the local header it points at. Refused: more than a workbook has
 * (entries, names, declared sizes in all or per part, a ratio no honest part has), encryption,
 * zip64 and several disks (nothing here can bound them), names that are not plain paths or that
 * repeat, parts that overlap or reach into the directory (the overlapping zip bomb). Declared sizes
 * are a claim, not a fact: whoever inflates a part holds it to its declared size.
 */
export function readZipDirectory(bytes: Uint8Array): ZipDirectoryRead {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (
    buffer.length < ZIP_END_RECORD_BYTES ||
    buffer.readUInt32LE(0) !== ZIP_LOCAL_HEADER_SIGNATURE
  ) {
    return refused('not_zip');
  }

  const end = findEndRecord(buffer);

  if (end < 0) return refused('damaged');

  const extent = directoryExtent({ buffer, end });

  if (typeof extent === 'string') return refused(extent);

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let at = extent.offset;

  for (let index = 0; index < extent.entries; index += 1) {
    const read = readEntry({ buffer, at, limit: extent.offset + extent.size });

    if (typeof read === 'string') return refused(read);

    if (names.has(read.entry.name)) return refused('bad_name');

    names.add(read.entry.name);
    entries.push(read.entry);
    at = read.next;
  }

  const directory: ZipDirectory = { entries, dataEnd: extent.offset };

  return unsafeEntries({ entries, dataEnd: extent.offset })
    ? refused('unsafe')
    : { ok: true, directory };
}
