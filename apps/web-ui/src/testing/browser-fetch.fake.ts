import type { BrowserExchange } from './testing.types.js';

/**
 * A `fetch` that behaves like the browser's for one origin, over real HTTP: it adds `Origin` to a
 * write and `Sec-Fetch-Site: same-origin`, keeps the cookies the gateway sets in a jar the page's
 * code cannot read (`HttpOnly`), and sends them back with each request. `exchanges` is everything
 * it sent and received, whole. Tests only.
 */
export function createBrowserFetch(params: { origin: string }) {
  const jar = new Map<string, string>();
  const exchanges: BrowserExchange[] = [];
  const browserFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);

    headers.set('sec-fetch-site', 'same-origin');

    if (method !== 'GET') headers.set('origin', params.origin);

    if (jar.size > 0) {
      headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '));
    }

    const response = await fetch(url, { ...init, headers, redirect: 'manual' });

    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const [name = '', value = ''] = pair.split('=');

      jar.set(name, value);
    }

    exchanges.push({
      url: url.href,
      method,
      headers,
      status: response.status,
      responseHeaders: response.headers,
      responseBody: await response.clone().text(),
    });

    return response;
  };

  return { fetch: browserFetch, exchanges, cookieNames: () => [...jar.keys()] };
}
