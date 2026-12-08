import { z } from 'zod';

/**
 * One part of a file name a migration step may touch: lowercase letters, digits, dots, dashes and
 * underscores, starting with a letter or a digit, with no `..` in it and at most 128 characters. No
 * separator, so a part can never name another folder or climb out of the conversation's.
 */
export const conversationFileNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
  .refine((name) => !name.includes('..'));
