import { createClient } from '@sheavly/client/client/client.helper';
import { cuttingFetch } from './cutting-fetch.fake.js';
import { TEST_TOKEN } from './testing.constants.js';

/**
 * Test-only: a client of the server at `url` whose open streams `network.cut()` cuts, and that
 * opens again at once (it waits no time before it reconnects).
 */
export function cuttableClient(params: { url: string; token?: string }) {
  const network = cuttingFetch();
  const client = createClient({
    url: params.url,
    token: params.token ?? TEST_TOKEN,
    fetch: network.fetch,
    reconnect: { wait: () => new Promise((resolve) => setTimeout(resolve, 0)) },
  });

  return { client, network };
}
