import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loopbackNetwork, startPageServer } from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import { fetchOnce } from '../guarded-fetch.helper.js';
import { ResponseLimitError } from '../driver.errors.js';

let server: PageServer;
const network = loopbackNetwork();

beforeAll(async () => {
  server = await startPageServer({
    '/plain': (_request, response) => {
      response.setHeader('content-type', 'text/plain');
      response.setHeader('set-cookie', ['a=1; Path=/', 'b=2; Path=/']);
      response.end('hello');
    },
    '/gzip': (_request, response) => {
      response.setHeader('content-encoding', 'gzip');
      response.end(gzipSync('decoded body'));
    },
    '/moved': (_request, response) => {
      response.writeHead(302, { location: 'http://127.0.0.1:1/never-followed' });
      response.end();
    },
    '/echo-headers': (request, response) => {
      response.end(
        JSON.stringify({ cookie: request.headers.cookie ?? null, host: request.headers.host }),
      );
    },
    '/huge-declared': (_request, response) => {
      response.writeHead(200, { 'content-length': '2147483648' });
      response.flushHeaders();
    },
    '/endless': (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });

      const timer = setInterval(() => response.write('x'.repeat(10_000)), 1);

      response.on('close', () => clearInterval(timer));
    },
    '/silent': () => undefined,
  });
});

afterAll(async () => {
  await server.close();
});

function get(params: {
  path: string;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}) {
  return fetchOnce({
    network,
    maxBytes: params.maxBytes ?? 1000,
    timeoutMs: params.timeoutMs ?? 3000,
    signal: params.signal ?? new AbortController().signal,
    request: {
      url: server.url(params.path),
      method: 'GET',
      headers: {},
      body: null,
      reach: 'public',
    },
  });
}

describe('one request on the network for the browser', () => {
  it('returns the status, headers, body and cookies, with the cookies apart', async () => {
    const response = await get({ path: '/plain' });

    expect(response.status).toBe(200);
    expect(Buffer.from(response.body).toString()).toBe('hello');
    expect(response.headers['content-type']).toBe('text/plain');
    expect(response.setCookies).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(response.headers).not.toHaveProperty('set-cookie');
  });

  it('hands over the decoded body and drops the headers that describe the encoded one', async () => {
    const response = await get({ path: '/gzip' });

    expect(Buffer.from(response.body).toString()).toBe('decoded body');
    expect(response.headers).not.toHaveProperty('content-encoding');
    expect(response.headers).not.toHaveProperty('content-length');
  });

  it('does not follow a redirect: it returns it, for the caller to judge', async () => {
    const response = await get({ path: '/moved' });

    expect(response).toMatchObject({ status: 302, location: 'http://127.0.0.1:1/never-followed' });
  });

  it('sends the cookie it was given and its own host, and drops headers that are the connection`s', async () => {
    const response = await fetchOnce({
      network,
      maxBytes: 1000,
      timeoutMs: 3000,
      signal: new AbortController().signal,
      request: {
        url: server.url('/echo-headers'),
        method: 'GET',
        headers: { cookie: 'sid=1', host: 'evil.example', connection: 'upgrade', 'x-kept': '1' },
        body: null,
        reach: 'public',
      },
    });
    const seen = JSON.parse(Buffer.from(response.body).toString()) as {
      cookie: string | null;
      host: string;
    };

    expect(seen.cookie).toBe('sid=1');
    expect(seen.host).toBe(`app.example.com:${server.port}`);
  });

  it('refuses a body over the limit, and stops reading it', async () => {
    await expect(get({ path: '/endless', maxBytes: 50_000 })).rejects.toBeInstanceOf(
      ResponseLimitError,
    );
  });

  it('refuses a response that claims two gigabytes before reading any of it', async () => {
    const started = performance.now();

    await expect(get({ path: '/huge-declared' })).rejects.toBeInstanceOf(ResponseLimitError);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('gives up on a server that never answers, within the time limit', async () => {
    const started = performance.now();

    await expect(get({ path: '/silent', timeoutMs: 100 })).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('stops when the caller cancels', async () => {
    const cancel = new AbortController();
    const pending = get({ path: '/silent', signal: cancel.signal });

    setTimeout(() => cancel.abort(), 20);

    await expect(pending).rejects.toThrow();
  });
});
