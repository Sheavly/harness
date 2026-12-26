import { setTimeout as delay } from 'node:timers/promises';
import { PageActionError } from './driver.errors.js';

/** Waits `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Waits for `operation`, but not longer than `ms` and not past `signal`. A call into the browser
 * library that never comes back (a hung page) must not hold a tool: the wait ends with a
 * `PageActionError` (`timed-out` or `cancelled`) and the call is left to finish on its own.
 */
export async function bounded<T>(params: {
  operation: Promise<T>;
  ms: number;
  signal?: AbortSignal | undefined;
}): Promise<T> {
  const { operation, ms, signal } = params;
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const limits = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PageActionError('timed-out')), ms);
    onAbort = () => reject(new PageActionError('cancelled'));

    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    return await Promise.race([operation, limits]);
  } finally {
    clearTimeout(timer);

    if (onAbort) {
      signal?.removeEventListener('abort', onAbort);
    }

    // The abandoned side must not end the process when it fails later.
    operation.catch((caughtError: unknown) => caughtError);
    limits.catch((caughtError: unknown) => caughtError);
  }
}

/** Ends with `cancelled` when `signal` has aborted: the check every step of an action makes before it acts. */
export function checkpoint(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new PageActionError('cancelled');
  }
}

/** Waits `ms` milliseconds, or ends with `cancelled` the moment `signal` aborts. */
export async function pause(params: { ms: number; signal: AbortSignal }): Promise<void> {
  checkpoint(params.signal);

  try {
    // The timer of Node takes its own listener off the signal when it fires.
    await delay(params.ms, undefined, { signal: params.signal });
  } catch (caughtError) {
    // An abort is the only way the timer fails: it is a cancelled call, and anything else is not ours.
    if (params.signal.aborted) {
      throw new PageActionError('cancelled');
    }

    throw caughtError;
  }
}

/** Waits for `operation` to end, whichever way, for at most `ms`; never throws. */
export async function endsWithin(params: {
  operation: Promise<unknown>;
  ms: number;
}): Promise<void> {
  // The failure of the operation is the caller's to have seen (the call already ended with it).
  await Promise.race([
    params.operation.catch((caughtError: unknown) => caughtError),
    sleep(params.ms),
  ]);
}
