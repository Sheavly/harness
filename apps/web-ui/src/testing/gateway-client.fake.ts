import { createClient } from '@sheavly/client/client/client.helper';
import type { startGatewayFixture } from './gateway-fixture.fake.js';

/**
 * Test-only: the page's client, as `load-server-status` makes it (`gateway: true`, `/api` on the
 * gateway's origin), over the real HTTP of a started gateway. Its `fetch` is what a browser's is
 * for that origin: it adds the session `cookie`, `Origin` and `Sec-Fetch-Site`, and `sent` keeps
 * the headers of every request so a test can look for an `Authorization` header or a token.
 */
export function gatewayClientOf(params: {
  fixture: Awaited<ReturnType<typeof startGatewayFixture>>;
  cookie: string;
}) {
  const { fixture, cookie } = params;
  const origin = fixture.gateway.origin;
  const sent: Headers[] = [];
  const client = createClient({
    url: new URL('/api', origin).href,
    gateway: true,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);

      headers.set('cookie', cookie);
      headers.set('origin', origin);
      headers.set('sec-fetch-site', 'same-origin');
      sent.push(headers);

      return fetch(input, { ...init, headers });
    },
  });

  return { client, sent };
}
