import type { ExtensionLiveFrame } from '@sheavly/extension/live/live.types';

/**
 * What a live subscriber reads: the frames of the streams it asked for, only the newest unread one
 * of each when it fell behind, ending when its signal aborts, when it calls `return` or when the
 * conversation closes.
 * It must be read or aborted: a subscriber that does neither keeps its slot until the
 * conversation closes.
 */
export type LiveFrames = AsyncIterableIterator<ExtensionLiveFrame>;
