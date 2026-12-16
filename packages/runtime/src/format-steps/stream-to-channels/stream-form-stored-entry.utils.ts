import type { LegacyStreamEntry } from './stream-form.types.js';
import { storedStreamEntrySchema } from './stream-form-stored.validator.js';

/**
 * The stream entry that `json` holds, or undefined when it is none: one line of a conversation's
 * `stream.jsonl`, already parsed. It reads the forms an older version wrote as well as today's
 * (`mode` before it was `effort`, and a queue line that started or was refused before a queued
 * line had a message id), so a reader of a stored stream reads it with this, never with
 * `legacyStreamEntrySchema` alone, which refuses those lines.
 */
export function parseStoredStreamEntry(json: unknown): LegacyStreamEntry | undefined {
  const parsed = storedStreamEntrySchema.safeParse(json);

  return parsed.success ? parsed.data : undefined;
}
