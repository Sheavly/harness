import type { LiveFrames } from '../live/live.types.js';
import type { LiveConversation } from './conversations.types.js';

/**
 * Follows the live frames of `streams` in `live`, a conversation of `Conversations.get(id)` (which
 * throws `not_found` for one that is gone): the frames pushed from now on, only the newest unread
 * one of each stream for a slow reader, none stored or replayed (see `LiveFramesHub.follow`, which
 * says what it refuses). Ends when `signal` aborts, when the reader leaves or when the conversation
 * closes. It is a helper, not a `Conversations` method, because that service is at its line cap.
 */
export function followLiveFrames(params: {
  live: LiveConversation;
  streams: readonly string[];
  signal?: AbortSignal | undefined;
}): LiveFrames {
  const { live, streams, signal } = params;

  return live.harness.live.follow({ streams, signal });
}
