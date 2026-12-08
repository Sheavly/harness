import { z } from 'zod';

/**
 * What `format.json` holds: the version of the form the conversation's files are in, a whole
 * number from 0, and nothing else. Strict, so a file that says more than this code understands is
 * refused instead of read as if the rest were not there.
 */
export const formatFileSchema = z.strictObject({
  version: z.number().int().nonnegative(),
});
