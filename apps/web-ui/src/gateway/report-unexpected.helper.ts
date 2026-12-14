import type { ReportOutcome } from './gateway.types.js';

/**
 * Hands an unexpected error to the caller's callback, and survives the callback failing. The
 * callback is the caller's: if it throws, nothing is left to tell, and what must still happen (the
 * fixed 500 for the request, the next request) must not depend on it. A throw out of here would
 * be an unhandled rejection or an uncaught exception, which ends the process.
 */
export function reportSafely(params: {
  report: (error: unknown) => void;
  error: unknown;
}): ReportOutcome {
  try {
    params.report(params.error);

    return { reported: true };
  } catch (caughtError) {
    // The reporter itself failed: the one failure that is expected here, and the gateway goes on.
    return { reported: false, failure: caughtError };
  }
}
