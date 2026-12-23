import { IDLE_FRAME_SNAPSHOT } from '@sheavly/ui-runtime/frames/frames.constants';
import type { MediaSnapshot } from '@sheavly/ui-runtime/media/media.types';

/**
 * What a media component reads before its session is mounted (the first render, before the
 * effect): no frame, not captured, nothing to forward, and one object, so it is a store snapshot.
 */
export const NOT_MOUNTED_SNAPSHOT: MediaSnapshot = {
  frame: IDLE_FRAME_SNAPSHOT,
  captured: false,
  closed: false,
  accepts: [],
  version: 0,
};
