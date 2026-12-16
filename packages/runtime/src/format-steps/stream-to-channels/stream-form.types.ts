import type { z } from 'zod';
import type { legacyStreamEntrySchema } from './stream-form-entry.validator.js';

/** One line of an old conversation's `stream.jsonl`. */
export type LegacyStreamEntry = z.infer<typeof legacyStreamEntrySchema>;

/** What the migration makes of one parsed line of a stream. */
export type MigrationLine =
  | { read: 'entry'; entry: LegacyStreamEntry }
  | { read: 'skipped'; label: string; seq: number | undefined }
  | { read: 'invalid' };
