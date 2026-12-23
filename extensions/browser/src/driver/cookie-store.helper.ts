import { MAX_COOKIES_PER_HOP } from './driver.constants.js';
import type { StoredCookie } from './request-flow.types.js';
import { parseSetCookie } from './set-cookie.helper.js';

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
