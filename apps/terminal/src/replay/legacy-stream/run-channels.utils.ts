/** @deprecated The old stream form exists only for conversations stored before channels; it is removed together with the old stream types. */

import { z } from 'zod';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import type { EntryPlace } from '@sheavly/protocol/channel/channel.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { RunConversionError } from '../../errors/run-conversion.errors.js';

/**
 * The user messages of a run's final conversation (`messages.json`, parsed), as the history records
 * the builder takes: the position in the conversation is the `seq`. Only the user messages are
 * judged, as the store's history reader for a migration judges them: a prompt's text is all that is
 * read, and an entry of an older shape (a notice) must not fail the conversion. Undefined when the
 * conversation is not an array or a user message is not valid.
 */
export function userRecordsOf(conversation: unknown): HistoryRecord[] | undefined {
  const messages = z.array(z.unknown()).safeParse(conversation);

  if (!messages.success) return undefined;

  const records: HistoryRecord[] = [];

  for (const [seq, entry] of messages.data.entries()) {
    if (!isUserMessage(entry)) continue;

    const record = historyRecordSchema.safeParse({ seq, entry });

    if (!record.success) return undefined;

    records.push(record.data);
  }

  return records;
}

function isUserMessage(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && 'role' in entry && entry.role === 'user';
}

/**
 * The entries of all channels in the order the stream had: the builder stamps each with the
 * stream's `seq` (`order`), so a replay across the channels reads them as the old reader did. The
 * sort is stable and never changes an entry.
 */
export function entriesInStreamOrder(entries: readonly ChannelEntry[]): ChannelEntry[] {
  return entries.toSorted((a, b) => compareEntryOrder({ a: placeOf(a), b: placeOf(b) }));
}

/** A failure of the build as the closed reason it is: the builder's own, or `unexpected`. */
export function conversionErrorOf(caughtError: unknown): RunConversionError {
  if (caughtError instanceof RunConversionError) return caughtError;

  if (caughtError instanceof PreChannelError) {
    return new RunConversionError({ reason: caughtError.reason, cause: caughtError });
  }

  return new RunConversionError({ reason: 'unexpected', cause: caughtError });
}

/** Where an entry is, for `compareEntryOrder`: its stamp is a number or there is none. */
function placeOf(entry: ChannelEntry): EntryPlace {
  const { channel, cursor, at, order } = entry;

  return { channel, cursor, at, order: typeof order === 'number' ? order : undefined };
}
