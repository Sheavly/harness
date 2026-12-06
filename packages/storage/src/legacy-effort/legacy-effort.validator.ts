import { z } from 'zod';
import { legacyStreamEntrySchema } from '@sheavly/core/store/legacy-stream.validator';
import { profileSchema } from '@sheavly/protocol/profile/profile.validator';
import { storedConversationSchema } from '@sheavly/protocol/store/store.validator';
import {
  readLegacyConversationIndex,
  readLegacyProfile,
  readLegacyStreamEntry,
} from './legacy-effort.utils.js';
import { readLegacyTaskShapes } from './legacy-task.utils.js';

/** What `profile.json` holds, including the files written before "mode" became "effort". */
export const storedProfileFileSchema = z.preprocess(readLegacyProfile, profileSchema);

/** What a conversation's `index.json` holds, including the files written before "mode" became "effort". */
export const storedConversationIndexSchema = z.preprocess(
  readLegacyConversationIndex,
  storedConversationSchema,
);

/**
 * A line of a conversation's `stream.jsonl`, including the lines written before "mode" became
 * "effort", the queue lines written before a queued line had a message id, and the task snapshots
 * and summary failures written before they named their kind.
 */
export const storedStreamEntrySchema = z.preprocess(
  (input) => readLegacyTaskShapes(readLegacyStreamEntry(input)),
  legacyStreamEntrySchema,
);
