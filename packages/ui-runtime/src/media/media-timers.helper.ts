import type { MediaTimers } from './media.types.js';

/**
 * The timers a media session uses when the app gives none: the monotonic clock (`performance.now()`,
 * which never steps back with the wall clock) and `setTimeout`. A test gives its own and drives them.
 */
export function systemTimers(): MediaTimers {
  return {
    now: () => performance.now(),
    after: (ms, run) => {
      const handle = setTimeout(run, ms);

      return () => {
        clearTimeout(handle);
      };
    },
  };
}
