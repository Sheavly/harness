import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { MediaSession, MediaSnapshot } from '@sheavly/ui-runtime/media/media.types';

/** What `useMedia` mounts: the id of the media component, as the view's author wrote it. */
export type UseMediaParams = { id: ComponentId };

/**
 * What a media component gets to draw and act with. `snapshot` is the runtime's own (the newest
 * frame of the stream, whether the user has captured the component, the input kinds it forwards,
 * `closed` once its session is over), the same object until something changes. `capture`, `release`
 * and `send` are the session's, and answer `closed` until the component is mounted and after it is
 * not; none of them throws. The handle is the same object until the snapshot changes.
 */
export type MediaHandle = {
  snapshot: MediaSnapshot;
  capture: MediaSession['capture'];
  release: MediaSession['release'];
  send: MediaSession['send'];
};
