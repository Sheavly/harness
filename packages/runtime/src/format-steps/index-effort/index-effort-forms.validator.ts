import { z } from 'zod';

/** The reasoning effort values, frozen: an older index named them under `mode` with the same four. */
const effortValues = z.enum(['low', 'medium', 'high', 'extreme']);

const lowercaseUuid = z.uuid().regex(/^[0-9a-f-]{36}$/);
const timestamp = z.number().int().nonnegative();

/**
 * What an index holds apart from the effort: every field of both forms, written out here and
 * imported from nowhere, so a change to the live index schema never changes what this step reads
 * or checks.
 */
const sharedFields = {
  id: lowercaseUuid,
  title: z.string(),
  titleSource: z.enum(['default', 'prompt', 'user']).exactOptional(),
  modelId: lowercaseUuid,
  workspace: z.string(),
  profile: lowercaseUuid,
  status: z.enum(['open', 'closed', 'interrupted']),
  startedAt: timestamp,
  updatedAt: timestamp,
};

/**
 * An index as the version before the rename wrote it: `mode` where today's has `effort`. An index
 * that has an `effort` too is not this form (the new key wins, as it always has), so it is left
 * alone for `satisfied` to say it is done.
 */
export const oldIndexSchema = z
  .looseObject({ ...sharedFields, mode: effortValues })
  .refine((index) => !('effort' in index));

/** An index as this program writes it: `effort`. The form the step makes and checks its result against. */
export const currentIndexSchema = z.looseObject({ ...sharedFields, effort: effortValues });
