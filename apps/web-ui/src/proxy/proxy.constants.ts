import type { ProxyLimits } from './proxy.types.js';

/**
 * The time limits of a forwarded request, in milliseconds. `connectMs`: how long the backend has
 * to accept the connection (one on this machine answers at once). `responseMs`: how long it has
 * to start its answer, from the start of the request; the backend's own limit for an upload is
 * 125 s (`UPLOAD_REQUEST_TIMEOUT_MS` of its listen constants), so this is a little more and its
 * own 408 arrives first. A stream's headers come at once and nothing limits the stream after
 * them. For the server-sent event routes the backend heartbeats every 15 s, which a dead connection
 * fails to answer; the live frames route has NO heartbeat, so a silent client is noticed by the
 * transport alone. `bodyIdleMs`: how long a
 * request body may go without a byte before the gateway gives up on it, the backend's own idle
 * limit for an upload (`UPLOAD_IDLE_TIMEOUT_MS`).
 */
export const PROXY_LIMITS: ProxyLimits = {
  connectMs: 5_000,
  responseMs: 130_000,
  bodyIdleMs: 10_000,
};

/** Why a backend answer was not passed on; it holds no part of the answer, which carried the token. */
export const TOKEN_IN_RESPONSE_MESSAGE =
  'The backend answer carried the token, so it was not passed on';

/** The longest `Accept` or `Content-Type` value passed on. */
export const MAX_FORWARDED_HEADER_LENGTH = 256;

/** Printable ASCII only: a header value with anything else is not passed on. */
export const PRINTABLE_HEADER_VALUE = /^[\x20-\x7e]*$/;

/** What `Content-Length` may be: digits only, so no sign, space or exponent. */
export const DIGITS_ONLY = /^\d{1,15}$/;

/**
 * The headers of the backend's answer that are passed on, besides the gateway's own. Neither a
 * Content-Security-Policy nor a Content-Disposition is among them: the gateway sets its own policy
 * on every answer, and writes the disposition of a download itself.
 */
export const PASSED_RESPONSE_HEADERS: readonly string[] = [
  'content-type',
  'content-length',
  'x-accel-buffering',
];

/**
 * The policy of a stored file, whatever the backend says: sandboxed, no script, no frame, no
 * subresource, so a stored `text/html` or `image/svg+xml` cannot run in the page's origin.
 */
export const DOWNLOAD_POLICY = "sandbox; default-src 'none'";

/** What a stored file is always served as: a download, never shown by the browser itself. */
export const DOWNLOAD_DISPOSITION = 'attachment';

/** The name a download gets when the backend's own name is missing or not plain. */
export const FALLBACK_DOWNLOAD_NAME = 'download';

/** A file name that is passed on: plain letters, digits, dot, dash, underscore and space. */
export const SAFE_DOWNLOAD_NAME = /^[A-Za-z0-9._ -]{1,100}$/;

/** The quoted or bare `filename` of a Content-Disposition value; the extended `filename*` is not read. */
export const DISPOSITION_FILENAME = /;\s*filename\s*=\s*(?:"([^"\\;]*)"|([A-Za-z0-9._-]+))/i;

/** The first status that is a redirect, and the last: the gateway never passes one on. */
export const REDIRECT_STATUS_RANGE: readonly [number, number] = [300, 399];

/** Statuses that mean the token or the backend is not what was verified: never passed on. */
export const UNTRUSTED_STATUSES: readonly number[] = [401, 407];
