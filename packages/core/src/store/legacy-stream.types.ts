import type { z } from 'zod';
import type { legacyStreamEntrySchema } from './legacy-stream.validator.js';

/** One line of an old conversation's `stream.jsonl`. Legacy: deleted with the migration. */
export type LegacyStreamEntry = z.infer<typeof legacyStreamEntrySchema>;
