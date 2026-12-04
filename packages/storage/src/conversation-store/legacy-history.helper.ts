import path from 'node:path';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import { parseOrThrow } from '@sheavly/core/validation/validation.validator';
import { z } from 'zod';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile } from '../json-file/json-file.helper.js';
import { readJsonLines } from '../jsonl-file/jsonl-file.helper.js';
import { assertReadableFile, isRegularFile } from './channel-migration.helper.js';
import {
  HISTORY_LOG_FILE,
  LEGACY_HISTORY_FILE,
  MAX_LEGACY_HISTORY_BYTES,
} from './conversation-store.constants.js';

/** What `history.json` is: an array, of which only the user messages are looked into. */
const legacyHistorySchema = z.array(z.unknown());

function isUserMessage(message: unknown): boolean {
  return (
    typeof message === 'object' && message !== null && 'role' in message && message.role === 'user'
  );
}

/** A line of `history.jsonl` in the envelope shape: `{ seq, entry }` with a numeric `seq`. */
function envelopeOf(line: unknown): { seq: number; entry: unknown } | undefined {
  if (typeof line !== 'object' || line === null) return undefined;
  if (!('seq' in line) || typeof line.seq !== 'number' || !('entry' in line)) return undefined;

  return { seq: line.seq, entry: line.entry };
}

function userRecordOf(params: { file: string; seq: number; input: unknown }): HistoryRecord {
  const { file, seq, input } = params;

  return parseOrThrow({
    schema: historyRecordSchema,
    input,
    onInvalid: ({ error }) =>
      new StorageFileError({
        file,
        cause: error,
        reason: `message ${String(seq)} is not a user message (what it holds is not shown)`,
      }),
  });
}

async function* userMessagesOfArray(params: { file: string }): AsyncGenerator<HistoryRecord> {
  const { file } = params;
  const messages = await readJsonFile({ file, schema: legacyHistorySchema, holdsSecrets: true });

  for (const [seq, entry] of (messages ?? []).entries()) {
    if (isUserMessage(entry)) yield userRecordOf({ file, seq, input: { seq, entry } });
  }
}

/**
 * The user records of `history.jsonl`, read line by line. The envelope of every line is held to
 * what the model's reader holds it to: a line that is not `{ seq, entry }` with a numeric `seq`,
 * or whose `seq` is not the count of lines before it, is a damaged history and fails the read. Only
 * the entry is left unjudged unless it is a user message: the migration needs no other, and an
 * entry of an older shape (a notice) must not fail it. A line in the middle that is not JSON, and
 * a user record that is not valid, fail too. A cut-off last line is skipped by the line reader.
 */
async function* userRecordsOfLog(params: { file: string }): AsyncGenerator<HistoryRecord> {
  const { file } = params;
  let count = 0;

  for await (const value of readJsonLines({ file, schema: z.unknown() })) {
    const envelope = envelopeOf(value);

    if (envelope?.seq !== count) {
      throw new StorageFileError({
        file,
        cause: undefined,
        reason:
          envelope === undefined
            ? `line ${String(count)} is not a history record (what it holds is not shown)`
            : `history skips from ${String(count)} to ${String(envelope.seq)}`,
      });
    }

    if (isUserMessage(envelope.entry)) yield userRecordOf({ file, seq: count, input: value });

    count += 1;
  }
}

/**
 * The user messages of a conversation's main history, for the migration to channels (see
 * `ConversationStore.userMessagesForMigration`): from `history.jsonl` when the conversation has
 * one, read line by line, else from the user messages of `history.json`, which is read whole, as
 * it was always written whole. In both only user messages are parsed against the schema; any
 * other entry is never judged, since the migration needs none and an older shape must not fail
 * it. A conversation with neither file has none. A `history.jsonl` or `history.json` that is not
 * a regular file, or a `history.json` over `MAX_LEGACY_HISTORY_BYTES`, is a `StorageFileError`
 * before anything is read.
 */
export async function* userMessageRecords(params: {
  folder: string;
}): AsyncGenerator<HistoryRecord> {
  const { folder } = params;
  const log = path.join(folder, HISTORY_LOG_FILE);

  // A `history.jsonl` that is a link or a folder is refused, not skipped: only a missing one lets
  // the older form speak, so a foreign file never stands in for the conversation's history.
  await assertReadableFile({ file: log, maxBytes: Number.POSITIVE_INFINITY });

  if (await isRegularFile(log)) {
    yield* userRecordsOfLog({ file: log });

    return;
  }

  const file = path.join(folder, LEGACY_HISTORY_FILE);

  await assertReadableFile({ file, maxBytes: MAX_LEGACY_HISTORY_BYTES });

  yield* userMessagesOfArray({ file });
}
