import { createClient } from '@sheavly/client/client/client.helper';

/**
 * Test-only: a real client whose first stream request is answered with `text`, written as a
 * server-sent event stream exactly as given (a frame that is not JSON, one of the wrong shape), and
 * whose every later request is refused `busy`, so a client that reconnects ends instead of
 * reading the same bytes again. `requests` counts what it was asked.
 */
export function rawStreamClient(text: string) {
  let requests = 0;
  const client = createClient({
    url: 'http://server.test',
    token: 'secret-token-0123456789',
    fetch: () => {
      requests += 1;

      return Promise.resolve(
        requests === 1
          ? new Response(text, { headers: { 'content-type': 'text/event-stream' } })
          : Response.json({ error: { code: 'busy', message: 'busy' } }, { status: 503 }),
      );
    },
    reconnect: { attempts: 1, wait: () => Promise.resolve() },
  });

  return { client, requests: () => requests };
}
