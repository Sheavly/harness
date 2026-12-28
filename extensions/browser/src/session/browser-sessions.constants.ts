/** The work kind the browser of one agent's session runs as; the manifest declares it. */
export const BROWSER_WORK_KIND = 'browser.session';

/**
 * The most browsers alive at once in one conversation. Each is a Chrome process tree with its own
 * profile, proxy and memory, so the number of parallel sub-agents must not decide the user's
 * memory use; four covers a main agent and a few testers. A call past it fails at once with a
 * fixed message (nothing queues), and `browser_close` or an agent ending frees a slot.
 */
export const MAX_BROWSERS = 4;

/** What the browser's node says it is. */
export const BROWSER_WORK_DESCRIPTION = 'Browser session';

/** How long a request waits on the network before it is given up, unless the app says otherwise. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

/** The largest response the browser is given, unless the app says otherwise. */
export const DEFAULT_MAX_RESPONSE_BYTES = 10_000_000;
