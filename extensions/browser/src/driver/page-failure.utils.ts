import type { PageFailure } from './browser-driver.types.js';
import { PAGE_NETWORK_CODES } from './driver.constants.js';
import {
  DownloadRefusedError,
  NoReachableAddressError,
  PageActionError,
  PageRequestError,
  ResponseLimitError,
} from './driver.errors.js';

/** A failure of a page's fetch, marked as the page's when it is one, and as it was otherwise. */
export function asRequestFailure(caughtError: unknown): unknown {
  return isPageFailure(caughtError) ? new PageRequestError({ cause: caughtError }) : caughtError;
}

/**
 * Whether a failure is the page's and not the browser's: a server that does not answer, a port the
 * browser blocks, a response past the limit, a refused address or download. The agent sees these in
 * the page and its console, so the host is not told. Anything else is reported.
 */
export function isPageFailure(caughtError: unknown): boolean {
  if (
    caughtError instanceof DownloadRefusedError ||
    caughtError instanceof NoReachableAddressError ||
    caughtError instanceof ResponseLimitError
  ) {
    return true;
  }

  if (!(caughtError instanceof Error)) {
    return false;
  }

  // What `fetch` throws for any failure of the network, with the reason as its cause.
  if (caughtError instanceof TypeError && caughtError.message === 'fetch failed') {
    return true;
  }

  const code = 'code' in caughtError ? caughtError.code : undefined;

  return (
    caughtError.name === 'TimeoutError' ||
    caughtError.name === 'AbortError' ||
    PAGE_NETWORK_CODES.some((each) => each === code)
  );
}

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
