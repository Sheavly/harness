import type { z } from 'zod';
import type { mediaSchema } from './view-media.validator.js';

/** The `media` component as the wire holds it. */
export type MediaComponent = z.infer<typeof mediaSchema>;

/** What a key event says of itself that can spell Escape; every member may be anything. */
export type EscapeCandidate = {
  key?: unknown;
  code?: unknown;
  /** The legacy numeric codes a browser event still carries (`keyCode`, `which`). */
  legacyCode?: unknown;
  ctrl?: unknown;
};
