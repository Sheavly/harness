import type { PageFailure } from './browser-driver.types.js';
import { PAGE_FAILURE_MESSAGES } from './driver.constants.js';

/**
 * The browser could not be started. The message is fixed: it never carries a path, a URL or the
 * text of the library's own error (that is `cause`, for the problem report).
 */
export class BrowserUnavailableError extends Error {
  constructor(options?: { cause: unknown }) {
    super(
      'The browser could not be started. Install Google Chrome or Chromium, or set the browser.executable-path setting. No browser is downloaded.',
      options,
    );
    this.name = 'BrowserUnavailableError';
  }
}

/**
 * Too many browsers are open at once, one per agent. The message is fixed and tells the model what
 * to do: close its own or wait for another agent's.
 */
export class BrowserLimitError extends Error {
  constructor(readonly limit: { max: number; reserved: boolean }) {
    super(
      `Too many browsers are open at once (at most ${limit.max}, one per agent` +
        `${limit.reserved ? ', and one place is kept for the main agent' : ''}). ` +
        'Close one you no longer need with browser_close, or wait for another agent to finish, then try again.',
    );
    this.name = 'BrowserLimitError';
  }
}

/**
 * A page action failed. The message is one fixed sentence for the `code`: it holds no URL, no
 * page text and nothing the browser library said (that is `cause`, for the problem report).
 */
export class PageActionError extends Error {
  constructor(
    readonly code: PageFailure,
    options?: { cause: unknown },
  ) {
    super(PAGE_FAILURE_MESSAGES[code], options);
    this.name = 'PageActionError';
  }
}

/** A response was larger than the limit: the request is refused and nothing of it is kept. */
export class ResponseLimitError extends Error {
  constructor() {
    super('A response was larger than the limit.');
    this.name = 'ResponseLimitError';
  }
}

/** A page started a download, which is never accepted: it is cancelled and the host is told. */
export class DownloadRefusedError extends Error {
  constructor() {
    super('A download was refused.');
    this.name = 'DownloadRefusedError';
  }
}

/**
 * A host has no address that may be reached from where the request comes (one that is not where
 * its name says, or further than the requester may reach, or never reached at all): the request
 * is refused and nothing is sent.
 */
export class NoReachableAddressError extends Error {
  constructor() {
    super('The host has no address that may be reached from here.');
    this.name = 'NoReachableAddressError';
  }
}

/**
 * A page's own request failed on the network: the server is not there, is too slow or sends too
 * much, or its address may not be reached. The request fails in the page and nothing is reported.
 */
export class PageRequestError extends Error {
  constructor(options: ErrorOptions) {
    super('A request of the page failed.', options);
    this.name = 'PageRequestError';
  }
}

/**
 * A browser with a window could not start, so it is started without one: reported to the host,
 * never thrown. It holds the library's error as `cause` only, so no text of it is ever shown.
 */
export class HeadedLaunchFailedError extends Error {
  constructor(options: ErrorOptions) {
    super('The browser could not open a window, so it runs without one.', options);
    this.name = 'HeadedLaunchFailedError';
  }
}

/** The proxy refused a request: no ticket, a spent one, an address the guard refused, a redirect it cannot follow. */
export class StreamRefusedError extends Error {
  constructor() {
    super('The request was refused.');
    this.name = 'StreamRefusedError';
  }
}

/**
 * The network opened the connection of a relayed socket without handing it over, so it could be
 * neither held back nor ended: the socket is closed before it carries anything, and the host is told.
 */
export class UntrackedConnectionError extends Error {
  constructor() {
    super('A relayed connection was not handed over, so it cannot be ended.');
    this.name = 'UntrackedConnectionError';
  }
}

/** A stream went over what one may carry in a window of time, and was ended. */
export class StreamLimitError extends Error {
  constructor() {
    super('The stream carried more than it may.');
    this.name = 'StreamLimitError';
  }
}
