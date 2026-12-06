import path from 'node:path';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { storedStreamEntrySchema } from '../legacy-effort/legacy-effort.validator.js';
import { readJsonLines } from '../jsonl-file/jsonl-file.helper.js';
import { STREAM_FILE } from './conversation-store.constants.js';
import { asStoreError } from './conversation-store.utils.js';

/**
 * The entries of the `stream.jsonl` in `folder`, from `from` on, in the order the file holds them,
 * as the current schema reads them (the forms older releases wrote included). A conversation with
 * no stream reads as empty, and a line cut off by a crash is not yielded. Nothing writes this file
 * any more: it is read for the migration to channels, the reopen of a conversation that has none
 * and the comparison of the two restores. Rejects with a `StoreError` for a line the schema
 * refuses, naming the file and never what the line holds.
 */
export async function* readLegacyStream(params: {
  folder: string;
  from?: number;
}): AsyncGenerator<LegacyStreamEntry> {
  const { folder, from = 0 } = params;

  try {
    const file = path.join(folder, STREAM_FILE);

    for await (const entry of readJsonLines({ file, schema: storedStreamEntrySchema })) {
      if (entry.seq >= from) yield entry;
    }
  } catch (caughtError) {
    throw asStoreError(caughtError);
  }
}
