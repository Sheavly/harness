import { createAdaptorServer } from '@hono/node-server';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { onTestFinished } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import type { testBackend } from './backend.fake.js';
import { TEST_TOKEN } from './testing.constants.js';

/**
 * Test-only: serves `backend`'s HTTP app on a free port and returns the real client of it, so a
 * stream is followed over a socket as a client follows it. Closed, with the backend's
 * conversations, when the test ends.
 */
export async function clientOverSocket(backend: ReturnType<typeof testBackend>) {
  const server = createAdaptorServer({ fetch: backend.app.fetch, hostname: '127.0.0.1' });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(async () => {
    await backend.conversations.closeAll();
    (server as http.Server).closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const { port } = server.address() as AddressInfo;

  return createClient({ url: `http://127.0.0.1:${String(port)}`, token: TEST_TOKEN });
}
