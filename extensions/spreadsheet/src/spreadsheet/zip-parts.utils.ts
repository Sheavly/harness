// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { WORKER_MAX_INFLATED_BYTES } from './spreadsheet.constants.ts';
import type { PartRead, ZipDirectory } from './spreadsheet.types.ts';
import { inflateEntry } from './zip-entry.utils.ts';

/**
 * A reader of the parts of a workbook by name, keeping the count of bytes it has inflated: a part
 * whose declared size would take the total past `WORKER_MAX_INFLATED_BYTES` is not inflated at all
 * (`budget`), so a workbook of many large parts costs a bounded amount of work, and the sheets that
 * did not fit are told as not read. The directory was checked first, so each part's declared size
 * is already within the bounds for one part and for all of them.
 */
export function createPartReader(params: {
  bytes: Buffer;
  directory: ZipDirectory;
}): (name: string) => PartRead {
  const { bytes, directory } = params;
  const entries = new Map(directory.entries.map((entry) => [entry.name, entry]));
  let inflated = 0;

  return (name) => {
    const entry = entries.get(name);

    if (entry === undefined) return { part: 'missing' };

    if (inflated + entry.uncompressedSize > WORKER_MAX_INFLATED_BYTES) return { part: 'budget' };

    inflated += entry.uncompressedSize;

    const data = inflateEntry({ bytes, entry });

    return data === undefined ? { part: 'damaged' } : { part: 'ok', data };
  };
}
