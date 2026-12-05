import type { Schedule } from './views.types.js';

/**
 * The registry's clock in a running harness: a timer that never keeps the process alive, so a
 * window or a ttl left open cannot hold a closed conversation's process up.
 */
export const systemSchedule: Schedule = ({ callback, delayMs }) => {
  const timer = setTimeout(callback, delayMs);

  timer.unref();

  return () => clearTimeout(timer);
};
