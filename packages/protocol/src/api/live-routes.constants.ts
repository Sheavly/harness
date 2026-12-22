import { liveFrameHeaderSchema, liveRequestSchema } from '../live/live.validator.js';
import type { ApiRoute } from './api.types.js';

/**
 * The route that follows a conversation's live frames, part of `API_ROUTES`. Its answer is binary
 * and unbounded in time, not server-sent events and not JSON: see `encodeLiveFrame` for the format.
 */
export const LIVE_ROUTES = {
  streamLiveFrames: {
    effect: 'read',
    method: 'query',
    path: '/conversations/{id}/live',
    summary:
      'Follow the live frames of up to four streams an extension of the conversation has open, as length-prefixed binary frames that carry a JPEG, PNG or WebP image: only frames pushed after the request was accepted, the newest one when the reader is slow (older ones are dropped, never queued), and none of them stored or replayed',
    body: liveRequestSchema,
    response: { status: 200, frames: liveFrameHeaderSchema },
  },
} as const satisfies Record<string, ApiRoute>;
