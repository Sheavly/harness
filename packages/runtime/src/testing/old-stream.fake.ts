import type { ConversationFiles } from '@sheavly/core/store/format.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { userMessageRecords } from '../format-steps/stream-to-channels/stream-form-history.helper.js';
import {
  migrationStreamEntries,
  strictStreamEntries,
} from '../format-steps/stream-to-channels/stream-form-lines.helper.js';
import { readStoredLog } from '../format-steps/stream-to-channels/stream-form-stored-log.helper.js';
import type { LegacyStreamEntry } from '../format-steps/stream-to-channels/stream-form.types.js';
import type { StoredLog } from '../sessions/sessions.types.js';

/**
 * Test-only: the readers of the old forms, as the format steps use them, for a test in another
 * package (storage's real files adapter) that cannot import the step folder. The strict reader is
 * the tree for channels step's, the migration reader and the history reader the stream to channels
 * step's, and `storedLogOf` is what `ExistingChannelsTree` builds the tree from.
 */
export function oldStreamOf(files: ConversationFiles): AsyncIterable<LegacyStreamEntry> {
  return strictStreamEntries(files);
}

/** Test-only: the entries the stream to channels step builds from, with the labels it skipped. */
export function migrationStreamOf(params: {
  files: ConversationFiles;
  onSkipped?: (label: string) => void;
}): AsyncIterable<LegacyStreamEntry> {
  return migrationStreamEntries(params);
}

/** Test-only: the user messages of the main history, from `history.jsonl` or the oldest `history.json`. */
export function userMessagesOf(files: ConversationFiles): AsyncIterable<HistoryRecord> {
  return userMessageRecords(files);
}

/** Test-only: what a registry carries on from, read from the strict stream reader. */
export async function storedLogOf(files: ConversationFiles): Promise<StoredLog> {
  return readStoredLog(strictStreamEntries(files));
}
