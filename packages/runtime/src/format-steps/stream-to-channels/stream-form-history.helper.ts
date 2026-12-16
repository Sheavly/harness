import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { parseOrThrow } from '@sheavly/core/validation/validation.validator';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import { z } from 'zod';
import {
  HISTORY_LOG_FILE,
  LEGACY_HISTORY_FILE,
  MAX_LEGACY_HISTORY_BYTES,
} from './stream-form.constants.js';
import { fileRefusal, jsonLinesOf } from './stream-form-json-lines.helper.js';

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
    onInvalid: () =>
      fileRefusal({
        file,
        reason: `message ${String(seq)} is not a user message (what it holds is not shown)`,
        damaged: false,
      }),
  });
}

/**
 * `history.json` as the one array it is: its lines joined and parsed whole, as it was always
 * written whole. A single line past the port's line cap (32 MiB) is refused by the port, and the
 * lines together past `MAX_LEGACY_HISTORY_BYTES` are refused here, before more is held. A file
 * that is not there has no messages; one that is not an array is refused.
 */
async function legacyHistoryMessages(files: ConversationFiles): Promise<unknown[]> {
  const file = LEGACY_HISTORY_FILE;
  const lines: string[] = [];
  let bytes = 0;

  for await (const { text } of files.readTextLines(file)) {
    bytes += Buffer.byteLength(text) + 1;

    if (bytes > MAX_LEGACY_HISTORY_BYTES) {
      throw fileRefusal({
        file,
        reason: `it is over ${String(MAX_LEGACY_HISTORY_BYTES)} bytes, so it is not read and is left as it is`,
        damaged: false,
      });
    }

    lines.push(text);
  }

  if (lines.length === 0 && !(await files.exists(file))) return [];

  return parsedMessages({ file, text: lines.join('\n') });
}

function parsedMessages(params: { file: string; text: string }): unknown[] {
  const { file, text } = params;
  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch (caughtError) {
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    throw fileRefusal({
      file,
      reason: 'it is not valid JSON (it is not shown: a conversation is private)',
      damaged: false,
    });
  }

  const parsed = legacyHistorySchema.safeParse(json);

  if (!parsed.success) {
    throw fileRefusal({ file, reason: 'it is not an array of messages', damaged: false });
  }

  return parsed.data;
}

async function* userMessagesOfArray(files: ConversationFiles): AsyncGenerator<HistoryRecord> {
  const messages = await legacyHistoryMessages(files);

  for (const [seq, entry] of messages.entries()) {
    if (isUserMessage(entry)) {
      yield userRecordOf({ file: LEGACY_HISTORY_FILE, seq, input: { seq, entry } });
    }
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
async function* userRecordsOfLog(files: ConversationFiles): AsyncGenerator<HistoryRecord> {
  const file = HISTORY_LOG_FILE;
  let count = 0;

  for await (const { json } of jsonLinesOf({ files, file })) {
    const envelope = envelopeOf(json);

    if (envelope?.seq !== count) {
      throw fileRefusal({
        file,
        reason:
          envelope === undefined
            ? `line ${String(count)} is not a history record (what it holds is not shown)`
            : `history skips from ${String(count)} to ${String(envelope.seq)}`,
        damaged: false,
      });
    }

    if (isUserMessage(envelope.entry)) yield userRecordOf({ file, seq: count, input: json });

    count += 1;
  }
}

/**
 * The user messages of a conversation's main history, for the migration to channels: from
 * `history.jsonl` when the conversation has one, read line by line, else from the user messages of
 * `history.json`, which is read whole, as it was always written whole. In both only user messages
 * are parsed against the schema; any other entry is never judged, since the migration needs none
 * and an older shape must not fail it. A conversation with neither file has none. A `history.jsonl`
 * or `history.json` that is a symbolic link is refused before anything is read; a file of another
 * kind is not told from a missing one (see the comment in the body).
 */
export async function* userMessageRecords(files: ConversationFiles): AsyncIterable<HistoryRecord> {
  // A `history.jsonl` that is a symbolic link is refused, not skipped, so a link to a foreign file
  // never stands in for the conversation's history. Only a link is checked: the port has no call
  // for the kind of a file, and `exists` is true for a regular file only, so a folder (or any other
  // kind) named `history.jsonl` falls through to `history.json`, or to no history, and one named
  // `history.json` is opened as a file (a pipe there would block, as one named `stream.jsonl` does).
  await assertNotLink({ files, file: HISTORY_LOG_FILE });

  if (await files.exists(HISTORY_LOG_FILE)) {
    yield* userRecordsOfLog(files);

    return;
  }

  await assertNotLink({ files, file: LEGACY_HISTORY_FILE });

  yield* userMessagesOfArray(files);
}

async function assertNotLink(params: { files: ConversationFiles; file: string }): Promise<void> {
  const { files, file } = params;

  if (await files.isLink(file)) {
    throw fileRefusal({
      file,
      reason: 'it is not a regular file, so it is not read and is left as it is',
      damaged: false,
    });
  }
}
