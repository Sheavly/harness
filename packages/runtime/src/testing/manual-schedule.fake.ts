import type { Schedule } from '../views/views.types.js';

type Timer = { id: number; at: number; callback: () => void };

/**
 * Test-only: a clock a test drives. `schedule` is what a registry is given; `advance(ms)` moves
 * the clock and runs every timer that falls due, in the order of their time and then of their
 * scheduling, including the ones a callback schedules inside the span. Nothing waits for real time.
 */
export function manualSchedule() {
  const timers = new Map<number, Timer>();
  let now = 0;
  let issued = 0;

  const schedule: Schedule = ({ callback, delayMs }) => {
    issued += 1;

    const id = issued;

    timers.set(id, { id, at: now + delayMs, callback });

    return () => {
      timers.delete(id);
    };
  };

  const nextDue = (until: number): Timer | undefined =>
    [...timers.values()]
      .filter(({ at }) => at <= until)
      .sort((first, second) => first.at - second.at || first.id - second.id)[0];

  return {
    schedule,
    /** The fake time, in milliseconds since the clock was made. */
    get now() {
      return now;
    },
    /** How many timers are waiting. */
    get waiting() {
      return timers.size;
    },
    advance(ms: number) {
      const until = now + ms;

      for (let due = nextDue(until); due; due = nextDue(until)) {
        now = Math.max(now, due.at);
        timers.delete(due.id);
        due.callback();
      }

      now = until;
    },
  };
}
