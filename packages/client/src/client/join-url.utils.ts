function parsedOrUndefined(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch (caughtError) {
    // Only an unparseable URL is expected; the engine's message names the input, so it is dropped.
    if (caughtError instanceof TypeError) return undefined;

    throw caughtError;
  }
}

/**
 * Throws `TypeError` unless `url` is a base a gateway client may use: an absolute http(s) URL with
 * no user or password, no query and no fragment. The message is fixed and names no part of `url`,
 * so a credential put in one never reaches an error or a log.
 */
export function checkGatewayUrl(url: string): void {
  const parsed = parsedOrUndefined(url);
  const usable =
    parsed !== undefined &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    parsed.username === '' &&
    parsed.password === '' &&
    !/[?#]/.test(url);

  if (!usable) {
    throw new TypeError(
      'A gateway URL must be an absolute http(s) URL with no credentials, query or fragment',
    );
  }
}

/**
 * The URL of a route: `path` (it starts with `/`) after the path of `base`, so a base that holds a
 * prefix (`https://host/api`) keeps it. `new URL(path, base)` is not that: a path that starts with
 * `/` replaces the base's path. A trailing slash of the base is not doubled, and a query or
 * fragment of the base is dropped, as it was when the path replaced it. Throws `TypeError` for a
 * base that is not an absolute URL.
 */
export function joinUrl(params: { base: string; path: string }): URL {
  const { base, path } = params;
  const url = new URL(base);

  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  url.search = '';
  url.hash = '';

  return url;
}
