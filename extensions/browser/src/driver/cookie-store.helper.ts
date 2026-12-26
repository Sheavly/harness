import { MAX_COOKIES_PER_HOP } from './driver.constants.js';
import type { StoredCookie } from './request-flow.types.js';
import { parseSetCookie } from './set-cookie.helper.js';

/**
 * The `Cookie` header for a request the driver makes itself, from the cookies the jar holds for
 * its address. A partitioned cookie (CHIPS) belongs to one top-level site and is sent only in a
 * request of that site; the request here does not say which site it is of, so none is sent: a
 * cookie of another partition would otherwise cross to a site that was never given it. The cost is
 * that a partitioned cookie is not sent on the later hops of a redirect chain, where the browser
 * would have sent it within its own partition.
 */
export function cookieHeaderOf(
  cookies: readonly { name: string; value: string; partitionKey?: string | undefined }[],
): Record<string, string> {
  const sent = cookies.filter((cookie) => !cookie.partitionKey);

  return sent.length > 0
    ? { cookie: sent.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') }
    : {};
}

/**
 * Keeps the cookies a redirect response set, each on its own: a cookie the browser will not take
 * is reported and skipped, and the others are kept, so one hostile `Set-Cookie` cannot make the
 * rest, or the navigation that led here, fail. `add` puts one cookie into the browser.
 */
export async function keepCookies(params: {
  url: string;
  setCookies: readonly string[];
  nowSeconds: number;
  add: (cookie: StoredCookie) => Promise<void>;
  report: (caughtError: unknown) => void;
}): Promise<void> {
  const { url, nowSeconds, add, report } = params;

  for (const header of params.setCookies.slice(0, MAX_COOKIES_PER_HOP)) {
    const cookie = parseSetCookie({ header, url, nowSeconds });

    if (cookie === null) {
      continue;
    }

    try {
      await add(cookie);
    } catch (caughtError) {
      report(caughtError);
    }
  }
}
