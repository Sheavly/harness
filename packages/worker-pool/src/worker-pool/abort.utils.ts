import { WorkerPoolAbortedError } from './worker-pool.errors.js';

/** The signal's reason as an `Error` to reject with: an abort with a reason that is not one is wrapped. */
export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;

  if (reason instanceof Error) return reason;

  return new WorkerPoolAbortedError(reason);
}
