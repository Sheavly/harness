import type { FrameSnapshot } from './frames.types.js';

/** What nobody follows: no frame, and the same object every time, so it is a store snapshot. */
export const IDLE_FRAME_SNAPSHOT: FrameSnapshot = { status: 'idle', frame: undefined, version: 0 };

/** What cannot be followed here (no port, a stream the view does not own, too many streams). */
export const UNAVAILABLE_FRAME_SNAPSHOT: FrameSnapshot = {
  status: 'unavailable',
  frame: undefined,
  version: 0,
};
