/**
 * The built page is missing or unusable: its folder has no `index.html`, or holds more or larger
 * files than a page should. Raised at start, before the gateway listens; the message says what to
 * do and names no path.
 */
export class ClientNotBuiltError extends Error {
  override name = 'ClientNotBuiltError';
}
