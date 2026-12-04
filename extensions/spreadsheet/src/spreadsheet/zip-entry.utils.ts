// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { inflateRawSync } from 'node:zlib';
import { ZIP_METHOD_STORED } from './spreadsheet.constants.ts';
import type { ZipEntry } from './spreadsheet.types.ts';

/** Whether an error is zlib's own (corrupt or truncated data, or more output than allowed). */
function isInflateFailure(caughtError: unknown): boolean {
  const code = (caughtError as { code?: unknown } | null)?.code;

  return typeof code === 'string' && (code.startsWith('Z_') || code === 'ERR_BUFFER_TOO_LARGE');
}

/**
 * The inflated bytes of one part, or `undefined` when they are not what the directory declared. The
 * declared size is a claim: the inflate is held to it (`maxOutputLength`), so a part that says 10
 * KiB and inflates to a gibibyte is stopped at 10 KiB and refused, and one that ends short of its
 * claim is refused too. The directory was checked first (`readZipDirectory`), so the claim is
 * already within the bounds a workbook never nears.
 */
export function inflateEntry(params: { bytes: Buffer; entry: ZipEntry }): Buffer | undefined {
  const { bytes, entry } = params;
  const { method, dataOffset, compressedSize, uncompressedSize } = entry;
  const stored = bytes.subarray(dataOffset, dataOffset + compressedSize);

  if (method === ZIP_METHOD_STORED) return stored.length === uncompressedSize ? stored : undefined;

  try {
    // `maxOutputLength` of zero means "no limit" to zlib: an empty part needs no inflating.
    if (uncompressedSize === 0) return Buffer.alloc(0);

    const inflated = inflateRawSync(stored, { maxOutputLength: uncompressedSize });

    return inflated.length === uncompressedSize ? inflated : undefined;
  } catch (caughtError) {
    if (isInflateFailure(caughtError)) return undefined;

    throw caughtError;
  }
}
