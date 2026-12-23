import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import { ProcessKillError } from '../errors/process.errors.js';
import { PIPE_DRAIN_MS } from './process.constants.js';
import type { GracefulStop } from './process.types.js';

/** Signals a process group. Returns why it couldn't, unless the group had already exited. */
export function signalGroup(params: {
  pid: number;
  signal: NodeJS.Signals;
}): ProcessKillError | undefined {
  const { pid, signal } = params;

  try {
    process.kill(-pid, signal);
  } catch (caughtError) {
    // ESRCH: the group already exited, so there's nothing left to stop.
    if (errorCode(caughtError) === 'ESRCH') return undefined;

    return new ProcessKillError({ pid, cause: caughtError });
  }

  return undefined;
}

/**
 * Stops one command's process group in two steps: SIGTERM so it can clean up, then SIGKILL once
 * `graceMs` has passed. `onFailure` gets the error when a signal could not be delivered.
 */
export function gracefulStop(params: {
  pid: number | undefined;
  graceMs: number;
  onFailure: (failure: ProcessKillError) => void;
}): GracefulStop {
  const { pid, graceMs, onFailure } = params;
  let timer: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;

  return {
    stop: () => {
      if (pid === undefined || timer) return;

      const failed = signalGroup({ pid, signal: 'SIGTERM' });

      // The command may still be running: fail now rather than wait for a close that may never
      // come. Its group stays tracked, so the exit hook tries again.
      if (failed) {
        onFailure(failed);

        return;
      }

      // A grace period before a forced kill, not a command deadline: `withDeadline` still decides
      // whether the command timed out.
      timer = setTimeout(() => {
        const forced = signalGroup({ pid, signal: 'SIGKILL' });

        if (forced) onFailure(forced);
      }, graceMs);
    },
    // Only after a stop: a group that ended on its own may have had its id reused.
    sweep: () =>
      pid === undefined || !timer ? undefined : signalGroup({ pid, signal: 'SIGKILL' }),
    drainAfterExit: (settle) => {
      if (timer) drainTimer = setTimeout(settle, PIPE_DRAIN_MS);
    },
    dispose: () => {
      clearTimeout(timer);
      clearTimeout(drainTimer);
    },
  };
}
