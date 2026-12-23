import type { FakeTimers } from './fake-timers.types.js';

/** A clock at `start` milliseconds and no timer: nothing runs until `advance` says time passed. */
export function fakeTimers(start = 1_000): FakeTimers {
  let current = start;
  const waiting = new Map<number, { at: number; run: () => void }>();
  let next = 0;

  const earliest = (limit: number) =>
    [...waiting.entries()]
      .filter(([, timer]) => timer.at <= limit)
      .sort(([, a], [, b]) => a.at - b.at)[0];

  return {
    now: () => current,
    after: (ms, run) => {
      const id = next;

      next += 1;
      waiting.set(id, { at: current + ms, run });

      return () => {
        waiting.delete(id);
      };
    },
    advance: (ms) => {
      const limit = current + ms;

      for (let due = earliest(limit); due !== undefined; due = earliest(limit)) {
        const [id, timer] = due;

        waiting.delete(id);
        current = Math.max(current, timer.at);
        timer.run();
      }

      current = limit;
    },
    pending: () => waiting.size,
  };
}
