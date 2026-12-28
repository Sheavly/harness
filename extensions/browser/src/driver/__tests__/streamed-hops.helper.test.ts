import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { plainContext } from '../../testing/fetch-context.fake.js';
import { policyGuard } from '../../testing/real-browser.fake.js';
import { StreamRefusedError } from '../driver.errors.js';
import { pinnedNetwork } from '../pinned-network.helper.js';
import { fetchStreamed } from '../streamed-hops.helper.js';

describe('the hops of a streamed request', () => {
  it('never asks for the proxy itself, before any connection is made to it', async () => {
    // Nothing listens on this port: a connection made to it would fail with another error.
    const target = 'http://127.0.0.1:1/anything';
    const guard = policyGuard();

    await expect(
      fetchStreamed({
        ticket: {
          context: plainContext(),
          method: 'GET',
          url: target,
          target,
          reach: 'loopback',
          scope: 'loopback',
          owner: {},
          decide: (hop) => guard({ url: hop.url, kind: 'subresource', reach: hop.reach }),
        },
        headers: {},
        body: null,
        options: {
          network: pinnedNetwork(),
          limits: { maxResponseBytes: 1000, requestTimeoutMs: 1000 },
          isCurrent: () => true,
          withCookies: async () => ({}),
          storeCookies: async () => undefined,
        },
        selfPort: 1,
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(StreamRefusedError);
  });
});

describe('a streamed request that needs a preflight and is redirected to another origin', () => {
  let server: Server;
  let port: number;
  let hits: string[];
  let allows = false;

  beforeEach(async () => {
    hits = [];
    allows = false;
    server = createServer((request, response) => {
      hits.push(`${request.method} ${request.url}`);

      if (request.url === '/start') {
        response.writeHead(302, { location: `http://localhost:${port}/target` });
        response.end();

        return;
      }

      const origin = `http://127.0.0.1:${port}`;

      if (request.method === 'OPTIONS') {
        response.writeHead(
          204,
          allows
            ? {
                'access-control-allow-origin': origin,
                'access-control-allow-methods': 'GET',
                'access-control-allow-headers': 'x-custom',
              }
            : {},
        );
        response.end();

        return;
      }

      response.writeHead(200, { 'access-control-allow-origin': origin });
      response.end('fine');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** A streamed request of the page of this machine's own origin, with a header the page set. */
  function stream() {
    const guard = policyGuard();
    const url = `http://127.0.0.1:${port}/start`;

    return fetchStreamed({
      ticket: {
        context: { documentOrigin: `http://127.0.0.1:${port}`, cors: true, cookie: undefined },
        method: 'GET',
        url,
        target: url,
        reach: 'loopback',
        scope: 'loopback',
        owner: {},
        decide: (hop) => guard({ url: hop.url, kind: 'subresource', reach: hop.reach }),
      },
      headers: { 'x-custom': '1' },
      body: null,
      options: {
        network: pinnedNetwork(),
        limits: { maxResponseBytes: 10_000, requestTimeoutMs: 3000 },
        isCurrent: () => true,
        withCookies: async () => ({}),
        storeCookies: async () => undefined,
      },
      selfPort: 1,
      signal: new AbortController().signal,
    });
  }

  it('asks the server of the new address first, and goes on when it allows', async () => {
    allows = true;

    const answer = await stream();

    answer.body.destroy();
    await answer.release();
    expect(answer.status).toBe(200);
    expect(hits).toEqual(['GET /start', 'OPTIONS /target', 'GET /target']);
  });

  it('does not send the request to the new address when the server does not allow it', async () => {
    await expect(stream()).rejects.toBeInstanceOf(StreamRefusedError);
    expect(hits).toEqual(['GET /start', 'OPTIONS /target']);
  });
});
