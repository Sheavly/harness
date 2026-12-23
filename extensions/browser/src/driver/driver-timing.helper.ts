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
