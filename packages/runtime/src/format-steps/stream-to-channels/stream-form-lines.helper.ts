import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { validate } from '@sheavly/core/validation/validation.validator';
import { STREAM_FILE } from './stream-form.constants.js';
import type { LegacyStreamEntry } from './stream-form.types.js';
import { fileRefusal, jsonLinesOf } from './stream-form-json-lines.helper.js';
import { migrationLineOf } from './stream-form-migration.utils.js';
import { storedStreamEntrySchema } from './stream-form-stored.validator.js';

/**
 * The entries of the conversation's `stream.jsonl` in the order the file holds them, as the current
 * schema reads them (the forms older releases wrote included). A conversation with no stream reads
 * as empty, and a line cut off by a crash is not yielded. Rejects with a `StoreError` for a line
 * the schema refuses, naming the file and never what the line holds.
 */
export async function* strictStreamEntries(
  files: ConversationFiles,
): AsyncIterable<LegacyStreamEntry> {
  for await (const { json, line } of jsonLinesOf({ files, file: STREAM_FILE })) {
    const result = validate({ schema: storedStreamEntrySchema, input: json });

    if (!result.success) {
      throw fileRefusal({
        file: STREAM_FILE,
        reason: `line ${String(line)} is not what it should be:\n${result.details}`,
        damaged: true,
      });
    }

    yield result.data;
  }
}

/**
 * The entries of the conversation's `stream.jsonl` that the migration to channels reads, line by
 * line. Only the shape of a line is judged here: an event the schema no longer knows is skipped and
 * counted, and nothing else is let through unless it is valid. An entry that is not valid fails the
 * read with a `StoreError` that names the line and never shows it. `onSkipped` is told the label of
 * each skipped entry as it is met (its event type when that is a plain identifier, else `(other)`),
 * never anything else of it.
 *
 * Like the strict reader, every line holds the next `seq`: a gap or a repeat fails the read, a
 * skipped line included, since it used its `seq`. A skipped line with no readable `seq` is not
 * compared, and still uses its place.
 */
export async function* migrationStreamEntries(params: {
  files: ConversationFiles;
  onSkipped?: ((label: string) => void) | undefined;
}): AsyncIterable<LegacyStreamEntry> {
  const { files, onSkipped } = params;
  let expected = 0;

  for await (const { json, line } of jsonLinesOf({ files, file: STREAM_FILE })) {
    const read = migrationLineOf(json);

    if (read.read === 'invalid') {
      throw fileRefusal({
        file: STREAM_FILE,
        reason: `line ${String(line)} is not a stream entry (what it holds is not shown)`,
        damaged: false,
      });
    }

    const seq = read.read === 'entry' ? read.entry.seq : read.seq;

    if (seq !== undefined && seq !== expected) {
      throw fileRefusal({
        file: STREAM_FILE,
        reason: `stream skips from ${String(expected)} to ${String(seq)} at line ${String(line)}`,
        damaged: false,
      });
    }

    expected += 1;

    if (read.read === 'entry') {
      yield read.entry;
    } else {
      onSkipped?.(read.label);
    }
  }
}
