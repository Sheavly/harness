import {
  CONTROL_OR_BIDI,
  DOT_NAMES,
  EXTENDED_NAME,
  MAX_NAME_LENGTH,
  PATH_SEPARATORS,
  PERCENT_OR_PLAIN,
  PLAIN_NAME,
  QUOTED_ESCAPE,
  SUPPORTED_CHARSET,
} from './content-disposition.constants.js';

/**
 * A safe name to show for the file a `Content-Disposition` names, or undefined when it gives none
 * that is usable. `filename*` (UTF-8 only) is preferred, then the plain `filename`. The name is
 * the last path component, with control and bidirectional characters removed, at most
 * `MAX_NAME_LENGTH` characters, and never empty, `.` or `..`. It is still a server's choice: a
 * caller that writes a file to disk must pick its own path and never build one from this.
 */
export function fileNameOf(header: string | null): string | undefined {
  if (header === null) return undefined;

  return safeName(extendedName(header)) ?? safeName(plainName(header));
}

/** The decoded `filename*`; undefined when absent or in a charset other than UTF-8. */
function extendedName(header: string): string | undefined {
  const match = EXTENDED_NAME.exec(header);

  if (match?.[1]?.toLowerCase() !== SUPPORTED_CHARSET) return undefined;

  return decodePercent(match[2] ?? '');
}

/** The plain `filename` parameter, quoted escapes resolved. */
function plainName(header: string): string | undefined {
  const match = PLAIN_NAME.exec(header);

  return match?.[1]?.replaceAll(QUOTED_ESCAPE, '$1') ?? match?.[2];
}

/**
 * Percent-decodes to bytes and reads them as UTF-8: a `%` not followed by two hex digits stays
 * a literal, a character above U+00FF is kept as its own UTF-8 bytes, and a malformed sequence
 * becomes U+FFFD, so nothing a server sends throws or truncates.
 */
function decodePercent(encoded: string): string {
  const encoder = new TextEncoder();
  const chunks = [...encoded.matchAll(PERCENT_OR_PLAIN)].map(([, hex, plain]) =>
    hex === undefined ? encoder.encode(plain) : Uint8Array.of(Number.parseInt(hex, 16)),
  );

  return new TextDecoder().decode(Uint8Array.from(chunks.flatMap((chunk) => [...chunk])));
}

/** The last path component, cleaned and capped; undefined when nothing usable is left. */
function safeName(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;

  const component = raw
    .replaceAll(CONTROL_OR_BIDI, '')
    .split(PATH_SEPARATORS)
    .findLast((part) => part.trim() !== '');
  const name = Array.from(component ?? '')
    .slice(0, MAX_NAME_LENGTH)
    .join('')
    .trim();

  return name === '' || DOT_NAMES.includes(name) ? undefined : name;
}
