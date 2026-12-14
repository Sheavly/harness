/** Random bytes in a one-time code: 256 bits. */
export const CODE_BYTES = 32;

/** Random bytes in a session key: 256 bits, with no relation to the backend token. */
export const SESSION_KEY_BYTES = 32;

/** How long a one-time code works after it is issued; the browser opens within seconds. */
export const CODE_TTL_MS = 120_000;

/** A session ends after this long without a request. */
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;

/** A session ends this long after it started, however busy it is. */
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;

/** The most sessions held at once; the oldest ends when one more starts. */
export const MAX_SESSIONS = 8;

/** A session key is 32 random bytes as base64url: 43 characters of this alphabet. */
export const SESSION_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The name of the session cookie: plain, since a `__Host-` name needs Secure, which loopback HTTP lacks. */
export const SESSION_COOKIE_NAME = 'sheavly_ui';

/** The cookie lives as long as the session can: the absolute limit, in seconds. */
export const SESSION_COOKIE_MAX_AGE_SECONDS = SESSION_ABSOLUTE_MS / 1000;

/** The cookie's attributes: no script access, never sent cross-site, the whole origin, no Domain. */
export const SESSION_COOKIE_ATTRIBUTES = ['HttpOnly', 'SameSite=Strict', 'Path=/'];

/** The largest body of a code exchange: the JSON around one 43-character code fits well within it. */
export const MAX_EXCHANGE_BODY_BYTES = 256;

/** The only content type the code exchange takes. */
export const EXCHANGE_CONTENT_TYPE = 'application/json';

/** The status of a successful exchange or logout: nothing to say, the cookie is the answer. */
export const NO_CONTENT_STATUS = 204;
