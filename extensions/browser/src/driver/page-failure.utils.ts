import type { PageFailure } from './browser-driver.types.js';
import { PageActionError } from './driver.errors.js';

/** A failure of the browser library as the one fixed error a tool may say. */
export function asActionError(params: {
  caughtError: unknown;
  failure?: PageFailure;
}): PageActionError {
  const { caughtError, failure = 'navigation-failed' } = params;

  if (caughtError instanceof PageActionError) {
    return caughtError;
  }

  const blocked =
    caughtError instanceof Error && caughtError.message.includes('ERR_BLOCKED_BY_CLIENT');

  return new PageActionError(blocked ? 'blocked' : failure, { cause: caughtError });
}

/** What a page may be at: a web page, the blank page, or the browser's own error page. */
export function isExpectedLocation(url: string): boolean {
  return /^(https?:|about:blank$|chrome-error:)/u.test(url);
}
