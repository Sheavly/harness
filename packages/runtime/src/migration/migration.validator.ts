import { z } from 'zod';
import {
  MAX_ENTRY_TYPE_CHARS,
  MAX_OMITTED_CALL_CHARS,
} from '@sheavly/protocol/channel/channel.constants';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';

/**
 * What every stored entry must have for the transform to read the log: loose, since an entry keeps
 * its own fields and the transform looks at the ones it needs only when it needs them.
 */
export const storedEntrySchema = z.looseObject({
  channel: z.string(),
  cursor: z.string(),
  at: z.number(),
  type: z.string().min(1).max(MAX_ENTRY_TYPE_CHARS),
});

/** The type of an `event` entry's event, which is all that tells a pass-through event from one to place. */
export const eventTypeSchema = z.looseObject({ type: z.string() });

/** An `event_omitted` stub, for the fields the transform reads. */
export const omittedStubSchema = z.looseObject({
  eventType: z.string(),
  size: z.number().int().positive(),
  call: z
    .object({
      id: callIdSchema.min(1).max(MAX_OMITTED_CALL_CHARS),
      name: z.string().max(MAX_OMITTED_CALL_CHARS),
    })
    .exactOptional(),
});

/** A child's `opened` entry's `spawnedAt`: the cursor of its parent's channel it names. */
export const spawnedAtSchema = z.looseObject({ cursor: z.string() });

/** A `spawnedAt` whole: the parent's channel and the cursor in it. */
export const spawnedAtPositionSchema = z.looseObject({ channel: z.string(), cursor: z.string() });

/** What the migration reads of a channel's first entry to tell what the channel is: the kind of its node. */
export const openedNodeSchema = z.looseObject({
  type: z.literal('opened'),
  node: z.looseObject({ kind: z.string() }),
});
