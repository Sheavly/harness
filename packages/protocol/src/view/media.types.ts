import type { z } from 'zod';
import type { MEDIA_INPUT_EVENTS } from './media.constants.js';
import type { mediaInputBatchSchema, mediaInputSchema } from './media-input.validator.js';
import type { mediaSchema } from './view-media.validator.js';

/** One input a media component forwards, in the shape of the wire. */
export type MediaInput = z.infer<typeof mediaInputSchema>;

/** The input of one invocation: at most 64 events. */
export type MediaInputBatch = z.infer<typeof mediaInputBatchSchema>;

/** The `media` component as the wire holds it. */
export type MediaComponent = z.infer<typeof mediaSchema>;

/** The kinds of input a media component may declare it forwards. */
export type MediaInputKind = (typeof MEDIA_INPUT_EVENTS)[number];

/** What a key event says of itself that can spell Escape; every member may be anything. */
export type EscapeCandidate = {
  key?: unknown;
  code?: unknown;
  /** The legacy numeric codes a browser event still carries (`keyCode`, `which`). */
  legacyCode?: unknown;
  ctrl?: unknown;
};
