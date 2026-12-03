/** The characters `encodeURIComponent` leaves that RFC 8187 does not allow in `filename*`. */
export const RFC8187_UNRESERVED_GAPS = /['()*]/g;

/** What the backend's ASCII `filename="..."` fallback replaces: anything not printable ASCII, and quotes and backslashes. */
export const FALLBACK_UNSAFE = /[^ -~]|["\\]/gu;

/** The replacement of a character the fallback can't carry. */
export const FALLBACK_REPLACEMENT = '_';
