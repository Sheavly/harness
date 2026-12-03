import path from 'node:path';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import { parseOrThrow } from '@sheavly/core/validation/validation.validator';
import { z } from 'zod';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile } from '../json-file/json-file.helper.js';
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

async function* userMessagesOfArray(params: { file: string }): AsyncGenerator<HistoryRecord> {
  const { file } = params;
  const messages = await readJsonFile({ file, schema: legacyHistorySchema, holdsSecrets: true });

  for (const [seq, entry] of (messages ?? []).entries()) {
    if (!isUserMessage(entry)) continue;

    yield parseOrThrow({
      schema: historyRecordSchema,
      input: { seq, entry },
      onInvalid: ({ error }) =>
        new StorageFileError({
          file,
          cause: error,
          reason: `message ${String(seq)} is not a user message (what it holds is not shown)`,
        }),
    });
  }
}

/**
 * The user messages of a conversation's main history, for the migration to channels (see
 * `ConversationStore.userMessagesForMigration`): from `history.jsonl` when the conversation has
 * one, through `history` (the store's own log, which counts and checks it), else from the user
 * messages of `history.json`. The oldest form is read whole, as it was always written whole; a
 * message other than a user message is never parsed, since the migration needs none. A
 * conversation with neither file has none. A `history.jsonl` or `history.json` that is not a
 * regular file, or a `history.json` over `MAX_LEGACY_HISTORY_BYTES`, is a `StorageFileError`
 * before anything is read.
 */
export async function* userMessageRecords(params: {
  folder: string;
  history: () => AsyncIterable<HistoryRecord>;
}): AsyncGenerator<HistoryRecord> {
  const { folder, history } = params;
  const log = path.join(folder, HISTORY_LOG_FILE);

  // A `history.jsonl` that is a link or a folder is refused, not skipped: only a missing one lets
  // the older form speak, so a foreign file never stands in for the conversation's history.
  await assertReadableFile({ file: log, maxBytes: Number.POSITIVE_INFINITY });

  if (await isRegularFile(log)) {
    for await (const record of history()) if (record.entry.role === 'user') yield record;

    return;
  }

  const file = path.join(folder, LEGACY_HISTORY_FILE);

  await assertReadableFile({ file, maxBytes: MAX_LEGACY_HISTORY_BYTES });

  yield* userMessagesOfArray({ file });
}
