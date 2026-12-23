import { z } from 'zod';
import { attachmentRefSchema } from '../attachment/attachment.validator.js';
import {
  MAX_DEGRADABLE_ID_CHARS,
  MAX_MEDIA_ALT_CHARS,
  MAX_MEDIA_ASPECT,
  MAX_MEDIA_RATE,
  MEDIA_INPUT_EVENTS,
} from './media.constants.js';
import { COMPONENT_ID_PATTERN } from './view.constants.js';
import { actionRefSchema, framesSourceSchema } from './view.validator.js';

/** Which input a media component forwards, to which action, and how often at most. */
const mediaInputConfigSchema = z.strictObject({
  action: actionRefSchema,
  events: z
    .array(z.enum(MEDIA_INPUT_EVENTS))
    .min(1)
    .max(MEDIA_INPUT_EVENTS.length)
    .refine((events) => new Set(events).size === events.length, {
      message: 'an event kind is named once',
    }),
  maxRate: z.int().min(1).max(MAX_MEDIA_RATE).exactOptional(),
});

/**
 * A live picture bound to a frame stream, which can forward input to its extension (an extended
 * component, `proposed`: an extension opts in with `ui.proposed: ["media"]`). Its `id` is capped at
 * `MAX_DEGRADABLE_ID_CHARS` because its degradation derives ids from it, and its `alt` is
 * required: it is what a UI that does not draw media shows as the title.
 */
export const mediaSchema = z.strictObject({
  type: z.literal('media'),
  id: z
    .string()
    .regex(COMPONENT_ID_PATTERN)
    .max(MAX_DEGRADABLE_ID_CHARS)
    .brand<'ComponentId'>()
    .exactOptional(),
  alt: z.string().min(1).max(MAX_MEDIA_ALT_CHARS),
  source: framesSourceSchema,
  poster: attachmentRefSchema.exactOptional(),
  aspect: z.strictObject({
    w: z.int().min(1).max(MAX_MEDIA_ASPECT),
    h: z.int().min(1).max(MAX_MEDIA_ASPECT),
  }),
  input: mediaInputConfigSchema.exactOptional(),
});
