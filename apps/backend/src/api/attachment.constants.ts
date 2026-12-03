/**
 * The headers every downloaded file carries, besides its own `Content-Type` and
 * `Content-Disposition`. A file is a stranger's bytes served from the API's own origin, so it must
 * never be rendered or run there: `nosniff` keeps a browser from guessing a more dangerous type
 * than the stored one, the `sandbox` policy (with nothing allowed to load) makes a page that is
 * opened anyway inert and unable to reach the API, and `private, no-store` keeps the bytes out of
 * any shared or later cache.
 */
export const ATTACHMENT_DOWNLOAD_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'Cache-Control': 'private, no-store',
} as const;

/** The name a download has when the file was uploaded without one, followed by its reference. */
export const UNNAMED_DOWNLOAD_PREFIX = 'attachment-';

/** What a download's file name may not hold: quotes, path separators and line breaks. */
export const UNSAFE_FILE_NAME_CHARACTERS = /["'\\/\r\n]/g;

/** The characters `encodeURIComponent` leaves that a `filename*` value (RFC 8187) must encode. */
export const EXTENDED_VALUE_RESERVED = /['()*]/g;

/** The message of an upload that broke off before its last byte; fixed, never the request's words. */
export const UPLOAD_INTERRUPTED_MESSAGE = 'The upload was interrupted: nothing was kept';

/** The message of an upload sent with no usable `Content-Type`. */
export const UPLOAD_MEDIA_TYPE_MESSAGE =
  'Send the file with its media type as the Content-Type, such as image/png';

/** The message of an upload whose `name` query parameter is not a file name. */
export const UPLOAD_NAME_MESSAGE =
  'The name query parameter must be one file name, with no path or control characters';
