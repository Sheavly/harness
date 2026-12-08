import { z } from 'zod';

/**
 * The head every entry of a channel the step writes has: the channel it belongs to, its type, its
 * cursor and when it was written, and whatever else the type holds. A frozen copy, written out
 * here and imported from nowhere, of the one thing the step's check needs of the form it writes;
 * the entries' bodies are the builder's and are pinned by the step's golden output instead.
 */
export const writtenEntrySchema = z.looseObject({
  channel: z.string().min(1),
  type: z.string().min(1),
  cursor: z.string().min(1),
  at: z.number(),
});
