import { z } from 'zod';
import { readLegacyStreamEntry } from './stream-form-effort.utils.js';
import { legacyStreamEntrySchema } from './stream-form-entry.validator.js';
import { readLegacyTaskShapes } from './stream-form-task.utils.js';

/**
 * A line of a conversation's `stream.jsonl`, including the lines written before "mode" became
 * "effort", the queue lines written before a queued line had a message id, and the task snapshots
 * and summary failures written before they named their kind.
 */
export const storedStreamEntrySchema = z.preprocess(
  (input) => readLegacyTaskShapes(readLegacyStreamEntry(input)),
  legacyStreamEntrySchema,
);
