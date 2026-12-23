/**
 * The most live subscribers one conversation serves at once. Each holds at most one frame for each
 * of the four streams it may follow (2 MiB each), and the frames are shared with the other
 * subscribers of the same stream, so the frames a conversation holds are at most this many times
 * four times 2 MiB: 128 MiB. A request past it is refused (`too_many_subscriptions`).
 */
export const MAX_LIVE_SUBSCRIBERS = 16;
