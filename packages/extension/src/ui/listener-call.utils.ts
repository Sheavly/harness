/** Warns that a reporter failed, by the kind of its failure only: its message could quote what was reported. */
function warnReporterFailed(caughtError: unknown): void {
  const kind = caughtError instanceof Error ? caughtError.name : 'unknown';

  process.emitWarning(`Reporting a listener failure failed (${kind}).`);
}

/**
 * Tells `report` of `error`, whatever it is (a string, `null`, an object whose getter throws).
 * A reporter that fails is not a second failure: it must not replace the error, escape into the
 * caller or become an unhandled rejection, so only the kind of its failure is warned. That holds
 * for one that throws and for an async one, or one that returns any thenable, that rejects: its
 * type says `void`, but an async function is assignable to it, so what it returns is settled here.
 */
export function reportSafely(params: {
  error: unknown;
  report: (error: unknown) => unknown;
}): void {
  try {
    Promise.resolve(params.report(params.error)).catch(warnReporterFailed);
  } catch (caughtError) {
    warnReporterFailed(caughtError);
  }
}

/**
 * Calls `listener` with `value` and never lets it fail the caller: a listener that throws (an
 * error or anything else), or returns a promise (or any thenable) that rejects, is told to
 * `report`, which a throwing reporter cannot escape either. Nothing is rethrown, so one listener
 * can neither stop the process nor the ones after it. A listener that never returns, or blocks,
 * cannot be stopped from here: it runs on the caller's turn.
 */
export function callListenerSafely<T>(params: {
  listener: (value: T) => unknown;
  value: T;
  report: (error: unknown) => unknown;
}): void {
  const { listener, value, report } = params;
  const failed = (error: unknown) => reportSafely({ error, report });

  try {
    // A returned thenable is settled here so its rejection is reported and never unhandled; a
    // `then` that throws rejects the promise made of it, so it cannot escape either.
    Promise.resolve(listener(value)).catch(failed);
  } catch (caughtError) {
    failed(caughtError);
  }
}
