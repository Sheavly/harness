import { z } from 'zod';
import { extensionQualifiedNameSchema } from '../extension/extension.validator.js';
import { timestampSchema } from '../time/time.validator.js';
import { LIVE_MEDIA_TYPES, MAX_LIVE_DIMENSION, MAX_LIVE_STREAMS } from './live.constants.js';

/** A live frame's media type: one of `LIVE_MEDIA_TYPES`, nothing else. */
const liveMediaTypeSchema = z.enum(LIVE_MEDIA_TYPES);

/**
 * The body of the live request: the streams to follow, by their namespaced names
 * (`<extension>.<name>`, as the manifest declares them). At least one, at most `MAX_LIVE_STREAMS`,
 * none twice, so a request has one way to be written and costs a bounded number of slots.
 */
export const liveRequestSchema = z.strictObject({
  streams: z
    .array(extensionQualifiedNameSchema)
    .min(1)
    .max(MAX_LIVE_STREAMS)
    .refine((names) => new Set(names).size === names.length, {
      error: 'a stream is named once',
    }),
});

/**
 * The header of one frame on the live wire. `seq` counts the frames a stream has passed in this
 * conversation, from 0 (a frame the host dropped still takes a number, so a gap says some were
 * dropped), `at` is when the host took the frame, and `width` and `height` are the pixels the
 * producer declared. Strict: a header with a field of its own is refused, never ignored.
 */
export const liveFrameHeaderSchema = z.strictObject({
  stream: extensionQualifiedNameSchema,
  seq: z.int().nonnegative(),
  mediaType: liveMediaTypeSchema,
  width: z.int().min(1).max(MAX_LIVE_DIMENSION),
  height: z.int().min(1).max(MAX_LIVE_DIMENSION),
  at: timestampSchema,
});
