import { EXTENDED_NAME, PERCENT_OR_PLAIN } from './content-disposition.constants.js';

/**
 * The file name a `Content-Disposition` gives, from its `filename*` parameter, decoded; undefined
 * when it has none. The bytes are decoded as UTF-8 and a malformed sequence becomes U+FFFD, so
 * nothing a server sends makes this throw. The name is for showing: a server chose it, so a caller
 * never uses it as a path.
 */
export function fileNameOf(header: string | null): string | undefined {
  const encoded = header === null ? undefined : EXTENDED_NAME.exec(header)?.[1];

  if (encoded === undefined) return undefined;

  const bytes = Uint8Array.from(
    encoded.replaceAll(PERCENT_OR_PLAIN, (_match, hex: string | undefined, plain: string) =>
      String.fromCharCode(hex === undefined ? plain.charCodeAt(0) : Number.parseInt(hex, 16)),
    ),
    (character) => character.charCodeAt(0),
  );

  return new TextDecoder().decode(bytes);
}
