/**
 * The headers every downloaded file carries, besides its own `Content-Type` and
 * `Content-Disposition`. A file is a stranger's bytes served from the API's own origin, so it must
 * never be rendered or run there: `nosniff` keeps a browser from guessing a more dangerous type
 * than the stored one, the `sandbox` policy (with nothing allowed to load) makes a page that is
 * opened anyway inert and unable to reach the API, and `private, no-store` keeps the bytes out of
 * any shared or later cache.
 */
export const ATTACHMENT_DOWNLOAD_HEADERS = {
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'Cache-Control': 'private, no-store',
} as const;

/**
 * The headers of the live frame stream, besides its `Content-Type`. The bytes are images an
 * extension pushed, served from the API's own origin and never to be rendered or run there, so
 * they carry the download's own protections: `nosniff`, an inert `sandbox` policy, `private,
 * no-store`, same-origin only; and no buffering proxy may hold a frame back.
 */
export const LIVE_STREAM_HEADERS = {
  ...ATTACHMENT_DOWNLOAD_HEADERS,
  'X-Accel-Buffering': 'no',
} as const;

/** The name a download has when the file was uploaded without one, followed by its reference. */
export const UNNAMED_DOWNLOAD_PREFIX = 'attachment-';

/**
 * What a download's file name may not hold: quotes, backslashes, path separators and line breaks.
 * An apostrophe is kept: `filename*` encodes it (`%27`), and only the plain fallback replaces it.
 */
export const UNSAFE_FILE_NAME_CHARACTERS = /["\\/\r\n]/g;

/** The characters `encodeURIComponent` leaves that a `filename*` value (RFC 8187) must encode. */
export const EXTENDED_VALUE_RESERVED = /['()*]/g;

/**
 * How long an upload's body may go without a byte before it is refused (`request_timeout`), and
 * how long the whole upload may take, from the request to the stored file, waiting for a reader
 * included. 32 MiB in 120 s is about 2.2 Mbit/s: a client slower than that cannot send the largest
 * file. The node server's request timeout for this route is a little longer
 * (`UPLOAD_REQUEST_TIMEOUT_MS`), so this answer is the coded one and not a closed socket.
 */
export const UPLOAD_IDLE_TIMEOUT_MS = 10_000;

/** See `UPLOAD_IDLE_TIMEOUT_MS`. */
export const UPLOAD_TOTAL_TIMEOUT_MS = 120_000;

/** The message of an upload whose body stopped or took too long; fixed, nothing was kept. */
export const UPLOAD_TIMEOUT_MESSAGE =
  'The upload was too slow (no data for too long, or not finished in time): nothing was kept';

/** The characters a download's plain `filename` fallback may not hold: anything but printable ASCII, and `"`, `\`, `'`, `/`, `%`. */
export const FALLBACK_UNSAFE_CHARACTERS = /[^\x20-\x7e]|["'\\/%]/g;

/** The message of an upload that broke off before its last byte; fixed, never the request's words. */
export const UPLOAD_INTERRUPTED_MESSAGE = 'The upload was interrupted: nothing was kept';

/** The message of an upload sent with no usable `Content-Type`. */
export const UPLOAD_MEDIA_TYPE_MESSAGE =
  'Send the file with its media type as the Content-Type, such as image/png';

/** The message of an upload whose `name` query parameter is not a file name. */
export const UPLOAD_NAME_MESSAGE =
  'The name query parameter must be one file name, with no path or control characters';
