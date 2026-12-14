/**
 * What the launch capture says when it runs where there is no window. It is also, on purpose, a
 * marker: a string that is in the built entry chunk exactly where the capture module is, so the
 * bundle test can see that the capture is evaluated before React and zod. Change the text and the
 * test's copy of it together.
 */
export const LAUNCH_CAPTURE_MARKER =
  'sheavly-launch-capture: there is no window to read the address from';

/** Where the page trades its one-time code for a session: the gateway's own route. */
export const SESSION_PATH = '/session';

/** Where the gateway forwards the backend's routes; the client's routes follow this prefix. */
export const API_PATH = '/api';

/**
 * The fragment key the launch code travels in. The gateway's `LAUNCH_FRAGMENT_KEY` is the same
 * word; a test compares them, since the page cannot import the Node side.
 */
export const LAUNCH_FRAGMENT_KEY = 'code';

/** A launch code is 32 random bytes as base64url: 43 characters of this alphabet. */
export const LAUNCH_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The type of the exchange body, the one type the gateway accepts there. */
export const EXCHANGE_CONTENT_TYPE = 'application/json';

/**
 * The longest version string the page draws. A semver of the contract is far shorter; a longer one
 * is not the server's, so the page shows the fixed error instead of a line it cannot lay out.
 */
export const MAX_VERSION_LENGTH = 64;

/** The status the gateway answers a refused request with, whatever the reason. */
export const REFUSED_STATUS = 403;

/** The words the page shows, one per state. */
export const STATUS_TEXT = {
  heading: 'Sheavly',
  loading: 'Connecting to the Sheavly server',
  serverVersion: 'Sheavly server',
  protocolVersion: 'protocol',
  linkUsed: 'This link was already used or has expired. Run `sheavly web` again to open a new one.',
  noSession: 'This page has no session. Run `sheavly web` in a terminal to open it.',
  unreachable: 'The Sheavly server is not reachable. Run `sheavly web` again.',
} as const;
