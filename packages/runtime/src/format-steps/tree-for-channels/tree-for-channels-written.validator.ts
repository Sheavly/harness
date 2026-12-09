import { z } from 'zod';

/**
 * What the step's check needs of the tree it writes: the opening entry of the tree channel, which
 * names its channel and type and holds a cursor and a time. A frozen copy, written out here and
 * imported from nowhere; the entries that follow are the live builder's, pinned by the step's
 * golden output instead.
 */
export const writtenTreeOpeningSchema = z.looseObject({
  channel: z.literal('tree'),
  type: z.literal('opened'),
  cursor: z.string().min(1),
  at: z.number(),
});
