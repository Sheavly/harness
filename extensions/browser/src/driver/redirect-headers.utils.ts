import { CROSS_ORIGIN_KEPT_HEADERS, CROSS_ORIGIN_KEPT_PREFIXES } from './driver.constants.js';

type Headers = Readonly<Record<string, string>>;

/**
 * The headers of a request without its `Cookie`, whatever its case. The browser's own `Cookie`
 * header says what it held for the address it first asked for; the cookies that go with each
 * address, the first and every redirect hop, are the jar's for that address alone, so this one is
 * never passed on.
 */
export function withoutCookie(headers: Headers): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'cookie'),
  );
}

/**
 * The `Referer` a request to another origin carries: the origin of the page that referred it and
 * nothing of its path or query (a browser's default policy), and none at all when the redirect
 * leaves https for http.
 */
function crossOriginReferer(params: { referer: string; to: URL }): string | null {
  if (!URL.canParse(params.referer)) {
    return null;
  }

  const from = new URL(params.referer);

  return from.protocol === 'https:' && params.to.protocol !== 'https:' ? null : `${from.origin}/`;
}

/**
 * The headers to send to the address a redirect leads to. Within one origin they are the same. To
 * another origin only what the browser itself sets for every request goes on: `Authorization`,
 * `Proxy-Authorization`, `Cookie` and every header the page set itself (a token in `X-Api-Key`,
 * say) stay behind, the `Origin` becomes `null` and the `Referer` is cut to its origin. A browser
 * drops the credentials the same way, and the rest is dropped to be safe, since a page can put any
 * secret it holds in any header it names.
 */
export function redirectedHeaders(params: { headers: Headers; from: string; to: string }): Headers {
  const { headers } = params;

  if (!URL.canParse(params.from) || !URL.canParse(params.to)) {
    return {};
  }

  const [from, to] = [new URL(params.from), new URL(params.to)];

  if (from.origin === to.origin) {
    return headers;
  }

  const kept: Record<string, string> = Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.toLowerCase();

      return (
        CROSS_ORIGIN_KEPT_HEADERS.includes(lower) ||
        CROSS_ORIGIN_KEPT_PREFIXES.some((prefix) => lower.startsWith(prefix))
      );
    }),
  );
  const referer = Object.entries(headers).find(([name]) => name.toLowerCase() === 'referer')?.[1];
  const origin = Object.keys(headers).some((name) => name.toLowerCase() === 'origin');
  const cutReferer = referer === undefined ? null : crossOriginReferer({ referer, to });

  return {
    ...kept,
    ...(cutReferer === null ? {} : { referer: cutReferer }),
    ...(origin ? { origin: 'null' } : {}),
  };
}
