/** @deprecated The old stream form exists only for conversations stored before channels; it is removed together with the old stream types. */

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { PreChannelBuilder } from '@sheavly/runtime/migration/pre-channel/pre-channel-builder.service';
import { SkippedEntryTally } from '@sheavly/runtime/migration/pre-channel/pre-channel-skipped.service';
import { RunConversionError } from '../../errors/run-conversion.errors.js';
import { MIGRATE_MAX_FILE_BYTES, RUN_FILES } from '../../workbook/workbook.constants.js';
import { runMetaSchema } from '../../workbook/workbook.validator.js';
import { RUN_FALLBACK_MODEL_ID, RUN_FALLBACK_TITLE } from './legacy-stream.constants.js';
import { conversionErrorOf, entriesInStreamOrder, userRecordsOf } from './run-channels.utils.js';
import { readRunStream } from './run-stream.utils.js';

/**
 * The channel entries of a workbook run saved with the old stream, built from the run's own files
 * and in the order the stream had (`order`), each as `{ channel, ...entry }`: what `channels.jsonl`
 * holds. It reads `sessions.sse` (the stream), `messages.json` (the run's final conversation, where
 * the prompts are) and `run.json` (a title, when it is there) and nothing else, and writes nothing.
 * A run has no history file, so what the history gives a conversation is not built: the prompt a
 * summary replaced, and a sub-agent's own history. All the entries are held while they are
 * sorted, which a run's size (megabytes) allows.
 *
 * Throws `RunConversionError` with a closed reason: the run has no stream or no conversation, one
 * of them cannot be read or is larger than `maxFileBytes`, or the builder refuses what it was
 * given (`PreChannelError`'s reason).
 */
export async function buildRunChannelEntries(params: {
  folder: string;
  /** The most bytes read of `sessions.sse` or `messages.json`; `MIGRATE_MAX_FILE_BYTES` by default. */
  maxFileBytes?: number | undefined;
}): Promise<ChannelEntry[]> {
  const { folder, maxFileBytes = MIGRATE_MAX_FILE_BYTES } = params;
  const streamText = await readOrThrow({
    file: path.join(folder, RUN_FILES.sessions),
    missing: 'no_stream',
    maxBytes: maxFileBytes,
  });
  const stream = readRunStream(streamText);

  if (stream.invalid > 0) throw new RunConversionError({ reason: 'stream_unreadable' });

  const prompts = await readUserRecords({ folder, maxBytes: maxFileBytes });
  const title = await readTitle(folder);

  try {
    return await drainedInStreamOrder({ stream, prompts, title });
  } catch (caughtError) {
    throw conversionErrorOf(caughtError);
  }
}

async function drainedInStreamOrder(params: {
  stream: { entries: LegacyStreamEntry[]; skipped: string[] };
  prompts: HistoryRecord[];
  title: string;
}): Promise<ChannelEntry[]> {
  const { stream, prompts, title } = params;
  const tally = new SkippedEntryTally();

  for (const label of stream.skipped) tally.note(label);

  const set = await PreChannelBuilder.build({
    conversation: { title, modelId: modelIdSchema.parse(RUN_FALLBACK_MODEL_ID), effort: 'medium' },
    stream: () => replayed(stream.entries),
    skippedEntries: () => tally.total,
    skippedByType: () => tally.counts(),
    history: () => replayed(prompts),
  });
  const entries: ChannelEntry[] = [];

  // One channel after the other, each to its end: the builder checks the whole at the last.
  for (const { channel, entries: channelEntries } of set.channels) {
    for await (const entry of channelEntries) entries.push({ ...entry, channel });
  }

  if (!set.report().ok) throw new RunConversionError({ reason: 'incomplete' });

  return entriesInStreamOrder(entries);
}

async function* replayed<T>(items: readonly T[]): AsyncGenerator<T> {
  yield* items;
}

/** The user messages of the run's conversation: required, since the prompts of its runs are only there. */
async function readUserRecords(params: {
  folder: string;
  maxBytes: number;
}): Promise<HistoryRecord[]> {
  const text = await readOrThrow({
    file: path.join(params.folder, RUN_FILES.messages),
    missing: 'messages_missing',
    maxBytes: params.maxBytes,
  });
  const records = userRecordsOf(parseOrUndefined(text));

  if (records === undefined) throw new RunConversionError({ reason: 'messages_unreadable' });

  return records;
}

/** The run's prompt name as the title a session with no snapshot gets; a fixed one without it. */
async function readTitle(folder: string): Promise<string> {
  const file = path.join(folder, RUN_FILES.meta);
  let text: string;

  try {
    text = await readFile(file, 'utf8');
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return RUN_FALLBACK_TITLE;

    throw new RunConversionError({ reason: 'unexpected', cause: caughtError });
  }

  const meta = runMetaSchema.safeParse(parseOrUndefined(text));

  return meta.success ? meta.data.prompt : RUN_FALLBACK_TITLE;
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (caughtError) {
    // A run.json that is not JSON only costs the title.
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    return undefined;
  }
}

/** The file's text, when it is a file no larger than `maxBytes` (it is held whole). */
async function readOrThrow(params: {
  file: string;
  missing: 'no_stream' | 'messages_missing';
  maxBytes: number;
}): Promise<string> {
  try {
    const info = await stat(params.file);

    if (!info.isFile()) throw new RunConversionError({ reason: 'unexpected' });

    if (info.size > params.maxBytes) throw new RunConversionError({ reason: 'too_large' });

    return await readFile(params.file, 'utf8');
  } catch (caughtError) {
    if (caughtError instanceof RunConversionError) throw caughtError;

    if (isMissingPath(caughtError)) throw new RunConversionError({ reason: params.missing });

    throw new RunConversionError({ reason: 'unexpected', cause: caughtError });
  }
}
