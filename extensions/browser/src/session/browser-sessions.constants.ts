/** The work kind the one browser of a session runs as; the manifest declares it. */
export const BROWSER_WORK_KIND = 'browser.session';

/** What the browser's node says it is. */
export const BROWSER_WORK_DESCRIPTION = 'Browser session';

/** How long a request waits on the network before it is given up, unless the app says otherwise. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

/** The largest response the browser is given, unless the app says otherwise. */
export const DEFAULT_MAX_RESPONSE_BYTES = 10_000_000;
