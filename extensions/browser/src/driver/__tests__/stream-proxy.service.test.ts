import { createServer, request as httpRequest } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import net from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { plainContext } from '../../testing/fetch-context.fake.js';
import { policyGuard } from '../../testing/real-browser.fake.js';
import type { AddressClass } from '../../url-policy/url-policy.types.js';
import type { FetchContext } from '../fetch-rules.types.js';
import { pinnedNetwork } from '../pinned-network.helper.js';
import { StreamProxy } from '../stream-proxy.service.js';
import {
  MAX_CONCURRENT_STREAMS,
  MAX_UNTICKETED_CONNECTIONS,
  PROXY_HEADERS_TIMEOUT_MS,
  TICKET_HEADER,
} from '../stream.constants.js';
import type { StreamProxyOptions, StreamTicket } from '../stream.types.js';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE = {};
const OTHER_PAGE = {};

let origin: Server;
let originPort: number;
let hits: string[];
let seenHeaders: Record<string, string | string[] | undefined>[];
let routes: Record<string, Handler>;
let proxy: StreamProxy;
let current: Set<object>;
let cookies: string[];

const originUrl = (path: string) => `http://127.0.0.1:${originPort}${path}`;

async function startProxy(extra: Partial<StreamProxyOptions> = {}): Promise<void> {
  proxy = new StreamProxy({
    network: pinnedNetwork(),
    limits: { maxResponseBytes: 1_000_000, requestTimeoutMs: 3000 },
    isCurrent: (owner) => current.has(owner),
    withCookies: async () => ({}),
    storeCookies: async ({ setCookies }) => {
      cookies.push(...setCookies);
    },
    ...extra,
  });
  await proxy.start();
}

beforeEach(async () => {
  hits = [];
  seenHeaders = [];
  cookies = [];
  current = new Set([PAGE]);
  routes = {};
  origin = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    seenHeaders.push(request.headers);
    (routes[(request.url ?? '').split('?')[0] ?? ''] ?? ((_q, r) => r.end('plain')))(
      request,
      response,
    );
  });
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', () => resolve()));
  originPort = (origin.address() as net.AddressInfo).port;
  await startProxy();
});

afterEach(async () => {
  await proxy.stop();
  origin.closeAllConnections();
  await new Promise<void>((resolve) => origin.close(() => resolve()));
});

/** A ticket for `method url`, as the route would make it, with the policy as the guard. */
function ticketFor(params: {
  url: string;
  method?: string;
  owner?: object;
  reach?: AddressClass;
  context?: FetchContext;
}): string {
  const guard = policyGuard();
  const ticket: StreamTicket = {
    context: params.context ?? plainContext(),
    method: params.method ?? 'GET',
    url: params.url,
    target: params.url,
    reach: params.reach ?? 'loopback',
    scope: 'loopback',
    owner: params.owner ?? PAGE,
    decide: (hop) => guard({ url: hop.url, kind: 'subresource', reach: hop.reach }),
  };

  return proxy.issue(ticket) ?? '';
}

type Answer = {
  status: number;
  body: string;
  chunks: { at: number; text: string }[];
  ended: boolean;
};

/** One request to the proxy as a browser makes it: the whole address as the target. */
function viaProxy(params: {
  url: string;
  method?: string;
  ticket?: string;
  body?: Buffer;
  headers?: Record<string, string>;
}): Promise<Answer> {
  return new Promise((resolve) => {
    const started = performance.now();
    const chunks: Answer['chunks'] = [];
    const answer = (status: number, ended: boolean) =>
      resolve({ status, ended, chunks, body: chunks.map((c) => c.text).join('') });
    const request = httpRequest(
      {
        host: '127.0.0.1',
        port: proxy.port,
        method: params.method ?? 'GET',
        path: params.url,
        headers: {
          host: new URL(params.url).host,
          ...(params.ticket !== undefined && { [TICKET_HEADER]: params.ticket }),
          ...params.headers,
        },
      },
      (response) => {
        response.on('data', (chunk: Buffer) =>
          chunks.push({ at: performance.now() - started, text: chunk.toString() }),
        );
        response.on('end', () => answer(response.statusCode ?? 0, true));
        response.on('close', () => answer(response.statusCode ?? 0, response.complete));
      },
    );

    request.on('error', () => answer(0, false));
    request.end(params.body);
  });
}

describe('what the proxy forwards', () => {
  it('forwards a request with its ticket, hides the ticket, and gives the answer as it comes', async () => {
    routes['/events'] = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: 1\n\n');
      setTimeout(() => response.write('data: 2\n\n'), 150);
      setTimeout(() => response.end('data: 3\n\n'), 300);
    };

    const url = originUrl('/events');
    const answer = await viaProxy({ url, ticket: ticketFor({ url }) });

    expect(answer.status).toBe(200);
    expect(answer.body).toBe('data: 1\n\ndata: 2\n\ndata: 3\n\n');
    expect(answer.chunks.length).toBeGreaterThanOrEqual(3);
    expect(answer.chunks[0]!.at).toBeLessThan(120);
    expect(answer.chunks.at(-1)!.at).toBeGreaterThanOrEqual(250);
    expect(seenHeaders[0]![TICKET_HEADER]).toBeUndefined();
    expect(seenHeaders[0]!['proxy-connection']).toBeUndefined();
  });

  it.each([
    ['no ticket', () => undefined],
    ['a ticket nobody made', () => 'f'.repeat(32)],
    ['a ticket for another method', () => ticketFor({ url: originUrl('/a'), method: 'POST' })],
    ['a ticket for another address', () => ticketFor({ url: originUrl('/b') })],
    [
      'a ticket of a page that is not current',
      () => ticketFor({ url: originUrl('/a'), owner: OTHER_PAGE }),
    ],
  ])('refuses a request with %s, and asks the server nothing', async (_name, ticket) => {
    const given = ticket();
    const answer = await viaProxy({
      url: originUrl('/a'),
      ...(given !== undefined && { ticket: given }),
    });

    expect(answer.status).toBe(403);
    expect(hits).toEqual([]);
  });

  it('spends a ticket on its first use, and refuses it the second time', async () => {
    const url = originUrl('/a');
    const ticket = ticketFor({ url });

    expect((await viaProxy({ url, ticket })).status).toBe(200);
    expect((await viaProxy({ url, ticket })).status).toBe(403);
    expect(hits).toEqual(['GET /a']);
  });

  it('spends a ticket even on a request it refuses, so a guess cannot be tried again', async () => {
    const ticket = ticketFor({ url: originUrl('/a') });

    expect((await viaProxy({ url: originUrl('/b'), ticket })).status).toBe(403);
    expect((await viaProxy({ url: originUrl('/a'), ticket })).status).toBe(403);
    expect(hits).toEqual([]);
  });

  it('carries no tunnel and no upgrade', async () => {
    const reply = await new Promise<string>((resolve) => {
      const socket = net.connect(proxy.port, '127.0.0.1', () => {
        socket.write(
          `CONNECT 127.0.0.1:${originPort} HTTP/1.1\r\nhost: 127.0.0.1:${originPort}\r\n\r\n`,
        );
      });
      let text = '';

      socket.on('data', (chunk) => (text += chunk.toString()));
      socket.on('close', () => resolve(text));
      socket.on('error', () => resolve(text));
    });

    expect(reply).toContain('403');
    expect(hits).toEqual([]);
  });

  it.each([
    '127.0.0.1',
    'localhost',
    '[::1]',
    '127.1',
    '2130706433',
    '0x7f.1',
    '127.0.0.2',
    '[::ffff:127.0.0.1]',
    'app.localhost',
    'localhost.',
  ])('never forwards to itself, written as %s', async (host) => {
    const own = `http://${host}:${proxy.port}/anything`;
    const answer = await viaProxy({ url: own, ticket: ticketFor({ url: own }) });

    expect(answer.status).toBe(403);
    expect(hits).toEqual([]);
  });
});

describe('connections that say nothing', () => {
  /** Opens `count` connections to the proxy that send nothing, and says how many are still open. */
  async function idleConnections(
    count: number,
  ): Promise<{ stillOpen: () => number; close: () => void }> {
    const held: net.Socket[] = [];

    for (let each = 0; each < count; each += 1) {
      const socket = net.connect(proxy.port, '127.0.0.1');

      socket.on('error', () => undefined);
      held.push(socket);
    }

    await new Promise((resolve) => setTimeout(resolve, 400));

    return {
      stillOpen: () => held.filter((socket) => !socket.destroyed).length,
      close: () => held.forEach((socket) => socket.destroy()),
    };
  }

  it('cannot take the places of the browser: the oldest idle ones are dropped, and a ticketed request still works', async () => {
    routes['/ok'] = (_request, response) => response.end('fine');

    const idle = await idleConnections(300);

    try {
      expect(idle.stillOpen()).toBeLessThanOrEqual(MAX_UNTICKETED_CONNECTIONS);

      const url = originUrl('/ok');
      const answer = await viaProxy({ url, ticket: ticketFor({ url }) });

      expect(answer.status).toBe(200);
      expect(answer.body).toBe('fine');
    } finally {
      idle.close();
    }
  });

  it('are closed when they send no headers within the time, which the browser never takes', async () => {
    const idle = await idleConnections(3);

    try {
      expect(idle.stillOpen()).toBe(3);

      await new Promise((resolve) => setTimeout(resolve, PROXY_HEADERS_TIMEOUT_MS + 2000));

      expect(idle.stillOpen()).toBe(0);
    } finally {
      idle.close();
    }
  }, 20_000);

  it('keeps the connection of a request that showed its ticket out of the count of the idle', async () => {
    routes['/ok'] = (_request, response) => response.end('fine');

    const url = originUrl('/ok');
    // One connection of the browser, kept alive: it asks twice, and the idle ones come between.
    const own = net.connect(proxy.port, '127.0.0.1');
    const asks = () =>
      new Promise<string>((resolve) => {
        let reply = '';

        own.on('data', (chunk) => {
          reply += chunk.toString();

          if (!reply.includes('fine')) {
            return;
          }

          own.removeAllListeners('data');
          resolve(reply);
        });
        own.write(
          `GET ${url} HTTP/1.1\r\nhost: ${new URL(url).host}\r\n${TICKET_HEADER}: ${ticketFor({ url })}\r\n\r\n`,
        );
      });

    own.on('error', () => undefined);

    // Its first request shows a ticket, so it is no longer one of the idle: what comes next can
    // drop the oldest idle connections, and not this one.
    expect(await asks()).toContain('200');

    const idle = await idleConnections(200);

    try {
      expect(own.destroyed).toBe(false);
      expect(await asks()).toContain('200');
    } finally {
      idle.close();
      own.destroy();
    }
  });
});

describe('a burst of connections right after the connection of the browser', () => {
  /** More than the proxy keeps of connections that have shown no ticket yet, before this was bounded by the count. */
  const BURST = 100;

  it('does not take the connection of the browser away before its first request is read', async () => {
    routes['/ok'] = (_request, response) => response.end('fine');

    const url = originUrl('/ok');
    // The browser's connection is made first and the burst follows in the same moment, so the
    // proxy accepts them together and reads what they send after.
    const own = net.connect(proxy.port, '127.0.0.1');
    const burst = Array.from({ length: BURST }, () => net.connect(proxy.port, '127.0.0.1'));
    const reply = new Promise<string>((resolve) => {
      let text = '';

      own.on('connect', () =>
        own.write(
          `GET ${url} HTTP/1.1\r\nhost: ${new URL(url).host}\r\n${TICKET_HEADER}: ${ticketFor({ url })}\r\n\r\n`,
        ),
      );
      own.on('data', (chunk) => {
        text += chunk.toString();

        if (text.includes('fine')) {
          resolve(text);
        }
      });
      own.on('close', () => resolve(text));
    });

    own.on('error', () => undefined);

    for (const socket of burst) {
      socket.on('error', () => undefined);
    }

    try {
      expect(await reply).toContain('200');
    } finally {
      own.destroy();
      burst.forEach((socket) => socket.destroy());
    }
  });
});

describe('what the proxy does with a redirect', () => {
  it('follows it under the guard, so an ordinary fetch of a local app that redirects still works', async () => {
    routes['/old'] = (_request, response) => {
      response.writeHead(302, { location: '/new', 'set-cookie': 'hop=1; Path=/' });
      response.end();
    };

    routes['/new'] = (_request, response) => response.end('landed');

    const url = originUrl('/old');
    // The request carried cookies, so its credentials were included: the hop's cookie is kept.
    const context = { documentOrigin: new URL(url).origin, cors: false, cookie: 'a=1' };
    const answer = await viaProxy({ url, ticket: ticketFor({ url, context }) });

    expect(answer.status).toBe(200);
    expect(answer.body).toBe('landed');
    expect(cookies).toEqual(['hop=1; Path=/']);
  });

  it('refuses a redirect to an address the guard refuses, and never asks it', async () => {
    routes['/old'] = (_request, response) => {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/' });
      response.end();
    };

    const url = originUrl('/old');
    const answer = await viaProxy({ url, ticket: ticketFor({ url }) });

    expect(answer.status).toBe(403);
    expect(hits).toEqual(['GET /old']);
  });

  it('refuses a redirect that would send a body again, and one that points nowhere', async () => {
    routes['/post'] = (_request, response) => {
      response.writeHead(307, { location: '/new' });
      response.end();
    };

    routes['/nowhere'] = (_request, response) => {
      response.writeHead(302);
      response.end();
    };

    const post = originUrl('/post');
    const nowhere = originUrl('/nowhere');

    expect(
      (
        await viaProxy({
          url: post,
          method: 'POST',
          body: Buffer.from('x'),
          ticket: ticketFor({ url: post, method: 'POST' }),
        })
      ).status,
    ).toBe(403);
    expect((await viaProxy({ url: nowhere, ticket: ticketFor({ url: nowhere }) })).status).toBe(
      403,
    );
    expect(hits).toEqual(['POST /post', 'GET /nowhere']);
  });

  it('stops a redirect loop at the hop limit', async () => {
    routes['/loop'] = (_request, response) => {
      response.writeHead(302, { location: '/loop' });
      response.end();
    };

    const url = originUrl('/loop');

    expect((await viaProxy({ url, ticket: ticketFor({ url }) })).status).toBe(403);
    expect(hits.length).toBeLessThanOrEqual(7);
  });
});

describe('what the proxy bounds', () => {
  it('ends the stream of a page the moment the page is retired, and drops its tickets', async () => {
    routes['/forever'] = (_request, response) => {
      response.writeHead(200);
      response.write('first');
    };

    const url = originUrl('/forever');
    const open = viaProxy({ url, ticket: ticketFor({ url }) });
    const waiting = ticketFor({ url: originUrl('/a') });

    await wait(200);

    const before = performance.now();

    proxy.endStreamsOf(PAGE);

    const answer = await open;

    expect(performance.now() - before).toBeLessThan(500);
    expect(answer.ended).toBe(false);
    expect((await viaProxy({ url: originUrl('/a'), ticket: waiting })).status).toBe(403);
  });

  it('closes a stream that goes silent', async () => {
    await proxy.stop();
    await startProxy({ idleMs: 300 });

    routes['/quiet'] = (_request, response) => {
      response.writeHead(200);
      response.write('first');
    };

    const url = originUrl('/quiet');
    const started = performance.now();
    const answer = await viaProxy({ url, ticket: ticketFor({ url }) });

    expect(answer.body).toBe('first');
    expect(answer.ended).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('cuts a stream that carries more than a window may, however it is sent', async () => {
    await proxy.stop();
    await startProxy({ limits: { maxResponseBytes: 5000, requestTimeoutMs: 3000 } });

    routes['/flood'] = (_request, response) => {
      response.writeHead(200);

      for (let i = 0; i < 40; i += 1) {
        response.write('x'.repeat(1000));
      }

      response.end();
    };

    const url = originUrl('/flood');
    const answer = await viaProxy({ url, ticket: ticketFor({ url }) });

    expect(answer.ended).toBe(false);
    expect(answer.body.length).toBeLessThan(40_000);
  });

  it('holds a number of streams at once, and refuses the next', async () => {
    routes['/hold'] = (_request, response) => {
      response.writeHead(200);
      response.write('x');
    };

    const open: Promise<Answer>[] = [];

    for (let i = 0; i < MAX_CONCURRENT_STREAMS; i += 1) {
      const url = originUrl(`/hold?n=${i}`);

      open.push(viaProxy({ url, ticket: ticketFor({ url }) }));
    }

    await wait(400);

    const url = originUrl('/hold?n=over');
    const over = await viaProxy({ url, ticket: ticketFor({ url }) });

    proxy.endStreamsOf(PAGE);
    await Promise.all(open);
    expect(over.status).toBe(503);
  });

  it('takes a request body only up to a limit', async () => {
    const url = originUrl('/upload');
    const big = Buffer.alloc(9 * 1024 * 1024, 1);
    const answer = await viaProxy({
      url,
      method: 'POST',
      body: big,
      ticket: ticketFor({ url, method: 'POST' }),
    });

    expect(answer.status === 403 || answer.status === 0).toBe(true);
    expect(hits).toEqual([]);
  });

  it('decodes a coded response so it can be counted, and refuses a coding it cannot decode', async () => {
    routes['/gz'] = (_request, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip' });
      response.end(gzipSync('decoded text'));
    };

    routes['/odd'] = (_request, response) => {
      response.writeHead(200, { 'content-encoding': 'compress' });
      response.end('x');
    };

    const gz = originUrl('/gz');
    const odd = originUrl('/odd');

    expect((await viaProxy({ url: gz, ticket: ticketFor({ url: gz }) })).body).toBe('decoded text');
    expect((await viaProxy({ url: odd, ticket: ticketFor({ url: odd }) })).status).toBe(403);
  });
});
