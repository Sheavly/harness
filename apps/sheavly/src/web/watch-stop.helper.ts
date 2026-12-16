import type { StopWatch } from './web.types.js';

/**
 * Starts listening for the first SIGINT, SIGTERM or SIGHUP (the terminal closing): `stopped`
 * settles when one arrives and `requested` says so. `once` removes each listener as it fires, so a
 * second Ctrl+C meets the default handler and ends the process at once, should the shutdown hang.
 * `release` removes all three; call it however the command ends, an error included, so no other
 * command keeps the handlers.
 */
export function watchStop(): StopWatch {
  let arrived = false;
  let resolveStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });
  const stop = () => {
    arrived = true;
    resolveStopped();
  };

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('SIGHUP', stop);

  return {
    stopped,
    requested: () => arrived,
    release: () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      process.off('SIGHUP', stop);
    },
  };
}
