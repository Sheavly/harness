/**
 * The `filename*` of a `Content-Disposition` (RFC 8187): its charset (captured) and its
 * percent-encoded value (captured). The value runs to the next `;` or space, so a server that
 * leaves a character a strict encoder escapes (a parenthesis) is still read.
 */
export const EXTENDED_NAME = /(?:^|[;\s])filename\*=([^']*)'[^']*'([^;\s]+)/i;

/** The plain `filename=` parameter: quoted (escapes kept, captured first) or a bare token. */
export const PLAIN_NAME = /(?:^|[;\s])filename=(?:"((?:[^"\\]|\\.)*)"|([^;\s"]+))/i;

/** A backslash escape inside a quoted string. */
export const QUOTED_ESCAPE = /\\(.)/g;

/** The only charset of `filename*` this client reads (compared case-insensitively). */
export const SUPPORTED_CHARSET = 'utf-8';

/** One percent-encoded byte (its hex digits captured), or a run of characters that are not one. */
export const PERCENT_OR_PLAIN = /%([0-9A-Fa-f]{2})|([^%]+|%)/gu;

/** Control characters and the bidirectional controls that can reorder what is shown. */
export const CONTROL_OR_BIDI = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** The separators a name is cut at, so only its last component is kept. */
export const PATH_SEPARATORS = /[/\\]/;

/** The longest display name returned, in characters. */
export const MAX_NAME_LENGTH = 255;

/** The names that are never a file's: they walk the path instead of naming it. */
export const DOT_NAMES: readonly string[] = ['.', '..'];
