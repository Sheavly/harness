import path from 'node:path';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { z } from 'zod';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonLines } from '../jsonl-file/jsonl-file.helper.js';
import { STREAM_FILE } from './conversation-store.constants.js';
import { migrationLineOf } from './migration-stream.utils.js';

/**
 * The entries of a conversation's `stream.jsonl` that the migration to channels reads, line by
 * line (see `ConversationStore.streamForMigration`). Only the shape of a line is judged here: an
 * event the schema no longer knows is skipped and counted, and nothing else is let through unless
 * it is valid. A line in the middle that is not JSON, and an entry that is not valid, fail the read
 * with a `StorageFileError` that names the line and never shows it. A cut-off last line is skipped
 * by the line reader. `onSkipped` is told the label of each skipped entry as it is met (its event
 * type when that is a plain identifier, else `(other)`), never anything else of it.
 *
 * Like the strict reader, every line holds the next `seq`: a gap or a repeat fails the read, a
 * skipped line included, since it used its `seq`. A skipped line with no readable `seq` is not
 * compared, and still uses its place.
 */
export async function* migrationStreamEntries(params: {
  folder: string;
  onSkipped?: ((label: string) => void) | undefined;
}): AsyncGenerator<LegacyStreamEntry> {
  const { folder, onSkipped } = params;
  const file = path.join(folder, STREAM_FILE);
  let line = 0;

  for await (const json of readJsonLines({ file, schema: z.unknown() })) {
    const expected = line;

    line += 1;

    const read = migrationLineOf(json);

    if (read.read === 'invalid') {
      throw new StorageFileError({
        file,
        cause: undefined,
        reason: `line ${String(line)} is not a stream entry (what it holds is not shown)`,
      });
    }

    const seq = read.read === 'entry' ? read.entry.seq : read.seq;

    if (seq !== undefined && seq !== expected) {
      throw new StorageFileError({
        file,
        cause: undefined,
        reason: `stream skips from ${String(expected)} to ${String(seq)} at line ${String(line)}`,
      });
    }

    if (read.read === 'entry') {
      yield read.entry;
    } else {
      onSkipped?.(read.label);
    }
  }
}
