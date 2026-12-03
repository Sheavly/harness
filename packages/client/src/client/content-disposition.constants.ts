/**
 * The `filename*` of a `Content-Disposition` (RFC 8187): UTF-8, its characters percent-encoded. The
 * value runs to the next `;` or space, so a server that leaves a character a strict encoder
 * escapes (a parenthesis) is still read.
 */
export const EXTENDED_NAME = /filename\*=UTF-8''([^;\s]+)/i;

/** One percent-encoded byte (its hex digits captured), or one plain character. */
export const PERCENT_OR_PLAIN = /%([0-9A-Fa-f]{2})|(.)/g;
