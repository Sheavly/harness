import type { MediaTimers } from '../media/media.types.js';

/** Timers a test drives: a monotonic clock that moves only when `advance` moves it. */
export type FakeTimers = MediaTimers & {
  /** Moves the clock on by `ms`, running each timer that falls due on the way, in order. */
  advance(ms: number): void;
  /** How many timers are waiting. */
  pending(): number;
};
