import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PageServer } from '../../testing/testing.types.js';
import {
  policyGuard,
  useRealBrowser,
  startPageServer,
  findSystemBrowser,
  html,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** A page that runs `body` (an async function body) and writes what it returns, as JSON, into itself. */
const running = (body: string | (() => string)) =>
  html(
    () => `<script>
      (async () => {
        const result = await (async () => { ${typeof body === 'function' ? body() : body} })().catch((e) => ({ failed: String(e) }));
        document.body.textContent = 'RESULT:' + JSON.stringify(result);
      })();
    </script>`,
  );

const serverSentEvents: Handler = (_request, response) => {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });

  let sent = 0;
  const timer = setInterval(() => {
    response.write(`data: ${sent}\n\n`);
    sent += 1;

    if (!(sent >= 8)) {
      return;
    }

    clearInterval(timer);
    response.end();
  }, 100);

  response.on('close', () => clearInterval(timer));
};

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a local page streams what its server sends', executable }),
  () => {
    let api: PageServer;
    const closed: string[] = [];
    const apiUrl = (path: string) => `http://127.0.0.1:${api.port}${path}`;
    const guard = policyGuard();
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000 },
      // The guard of the session would also refuse an address the user blocked: one is blocked here.
      guard: (request) =>
        request.url.includes('/blocked-by-the-user')
          ? Promise.resolve({ allowed: false })
          : guard(request),
      routes: () => ({
        '/events': serverSentEvents,
        '/endless': (_request, response) => {
          response.writeHead(200);
          response.write('start');
          response.on('close', () => closed.push('/endless'));
        },
        '/chunks': (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/plain' });

          let sent = 0;
          const timer = setInterval(() => {
            response.write(`chunk${sent}\n`);
            sent += 1;

            if (!(sent >= 6)) {
              return;
            }

            clearInterval(timer);
            response.end();
          }, 120);

          response.on('close', () => clearInterval(timer));
        },
        '/gz': (_request, response) => {
          response.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/plain' });
          response.end(gzipSync('compressed text'));
        },
        '/old': (_request, response) => {
          response.writeHead(302, { location: '/landed', 'set-cookie': 'hop=1; Path=/' });
          response.end();
        },
        '/landed': (_request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.end(`landed cookie=${_request.headers.cookie ?? ''}`);
        },
        // An address of another origin (the name of this machine, not its number), which a page of
        // this origin may not read unless the server of that address says so.
        '/secret': (_request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.end('B-SECRET');
        },
        '/secret-open': (request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.setHeader('access-control-allow-origin', request.headers.origin ?? '*');
          // The page's cookies were sent with the first request, and the route cannot tell whether
          // its credentials mode is include: the answer must allow credentials too.
          response.setHeader('access-control-allow-credentials', 'true');
          response.end('B-OPEN');
        },
        '/to-other-origin': (_request, response) => {
          response.writeHead(302, { location: `http://localhost:${world.server.port}/secret` });
          response.end();
        },
        '/to-other-origin-open': (_request, response) => {
          response.writeHead(302, {
            location: `http://localhost:${world.server.port}/secret-open`,
          });
          response.end();
        },
        '/run-cross-redirect': running(`
          const read = (url) => fetch(url).then(async (r) => r.status + ':' + (await r.text())).catch(() => 'blocked');
          const closed = await read('/to-other-origin');
          const open = await read('/to-other-origin-open');
          const direct = await read('http://localhost:' + location.port + '/secret');
          return { closed, open, direct };
        `),
        '/to-blocked': (_request, response) => {
          response.writeHead(302, { location: apiUrl('/blocked-by-the-user') });
          response.end();
        },
        '/set-cookie': (_request, response) => {
          response.writeHead(200, {
            'set-cookie': 'sid=abc; Path=/',
            'content-type': 'text/plain',
          });
          response.end('set');
        },
        '/ticket-seen': (request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.end(`ticket=${String(request.headers['x-sheavly-ticket'] ?? 'none')}`);
        },
        '/run-forged-header': running(`
          const response = await fetch('/ticket-seen', { headers: { 'x-sheavly-ticket': 'f'.repeat(32) } });
          return { status: response.status, text: await response.text() };
        `),
        '/whoami': (request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.end(`cookie=${request.headers.cookie ?? ''}`);
        },
        '/echo': (request, response) => {
          const chunks: Buffer[] = [];

          request.on('data', (chunk: Buffer) => chunks.push(chunk));
          request.on('end', () => {
            response.setHeader('content-type', 'text/plain');
            response.end(`${request.method}:${Buffer.concat(chunks).toString()}`);
          });
        },
        '/run-events': running(`
          const start = performance.now();
          const times = await new Promise((resolve) => {
            const seen = [];
            const source = new EventSource('/events');
            source.onmessage = () => { seen.push(Math.round(performance.now() - start)); if (seen.length === 8) { source.close(); resolve(seen); } };
            source.onerror = () => { source.close(); resolve(seen); };
          });
          return { times };
        `),
        '/run-fetch-stream': running(`
          const start = performance.now();
          const reader = (await fetch('/chunks')).body.getReader();
          const times = [];
          for (;;) { const { done } = await reader.read(); if (done) break; times.push(Math.round(performance.now() - start)); }
          return { times };
        `),
        '/run-abort': running(`
          const controller = new AbortController();
          const reader = (await fetch('/endless', { signal: controller.signal })).body.getReader();
          await reader.read();
          controller.abort();
          return { aborted: true };
        `),
        '/run-redirect': running(`
          await (await fetch('/set-cookie')).text();
          const response = await fetch('/old');
          return { status: response.status, text: await response.text() };
        `),
        '/run-cookie': running(`
          await (await fetch('/set-cookie')).text();
          return { whoami: await (await fetch('/whoami')).text() };
        `),
        '/run-gzip': running(`return { text: await (await fetch('/gz')).text() };`),
        '/run-post': running(`
          const response = await fetch('/echo', { method: 'POST', body: 'hello body' });
          const xhr = await new Promise((resolve) => { const r = new XMLHttpRequest(); r.open('PUT', '/echo'); r.onload = () => resolve(r.responseText); r.onerror = () => resolve('xhr failed'); r.send('xhr body'); });
          return { fetch: await response.text(), xhr };
        `),
        '/run-cors': running(
          () => `
          const other = '${apiUrl('')}';
          const results = {};
          results.allowed = await fetch(other + '/cors?cors=1', { credentials: 'include' }).then((r) => r.text()).catch((e) => 'blocked');
          results.preflighted = await fetch(other + '/cors?cors=1', { headers: { 'x-custom': '1' } }).then((r) => r.text()).catch((e) => 'blocked');
          results.noHeaders = await fetch(other + '/cors').then((r) => r.text()).catch((e) => 'blocked');
          return results;
        `,
        ),
        '/run-blocked': running(
          () => `
          const direct = await fetch('${apiUrl('/blocked-by-the-user')}').then((r) => r.status).catch(() => 'blocked');
          const redirected = await fetch('/to-blocked').then((r) => r.status).catch(() => 'blocked');
          return { direct, redirected };
        `,
        ),
      }),
    });

    beforeAll(async () => {
      api = await startPageServer({
        '/cors': (request, response) => {
          if (new URL(request.url ?? '', 'http://x').searchParams.has('cors')) {
            response.setHeader('access-control-allow-origin', request.headers.origin ?? '*');
            response.setHeader('access-control-allow-credentials', 'true');
            response.setHeader('access-control-allow-headers', 'x-custom');
          }

          response.setHeader('content-type', 'text/plain');
          response.end('cors ok');
        },
      });
    });

    afterAll(async () => {
      await api.close();
    });

    /** Visits a page of the local server that runs a script, and the result the script wrote. */
    async function resultOf(path: string): Promise<Record<string, unknown>> {
      await world.page.goto({ url: world.server.localUrl(path), signal: never });

      for (let attempt = 0; attempt < 80; attempt += 1) {
        const text = await world.page.text({ maxBytes: 5000, signal: never });

        if (text.startsWith('RESULT:')) {
          return JSON.parse(text.slice('RESULT:'.length)) as Record<string, unknown>;
        }

        await wait(100);
      }

      throw new Error('the page wrote no result');
    }

    it('gives an event stream to the page as the events are sent, not all at once', async () => {
      const { times } = (await resultOf('/run-events')) as { times: number[] };

      expect(times).toHaveLength(8);
      expect(times.at(-1)! - times[0]!).toBeGreaterThanOrEqual(500);
    });

    it('gives a streamed body to a fetch reader chunk by chunk', async () => {
      const { times } = (await resultOf('/run-fetch-stream')) as { times: number[] };

      expect(times.length).toBeGreaterThanOrEqual(4);
      expect(times.at(-1)! - times[0]!).toBeGreaterThanOrEqual(400);
    });

    it('ends the server side of a fetch the page aborts', async () => {
      closed.length = 0;
      await resultOf('/run-abort');
      await wait(600);

      expect(closed).toEqual(['/endless']);
    });

    it('does not give a page what a redirect of its fetch to another origin answered, unless that origin allows it', async () => {
      const result = (await resultOf('/run-cross-redirect')) as Record<string, string>;

      // Plain Chrome fails the fetch of an origin that does not allow the page; here the page gets
      // an empty refusal, which tells it nothing the failed fetch would not.
      expect(result).toEqual({ closed: '403:', open: '200:B-OPEN', direct: 'blocked' });
    });

    it('still follows the redirect of an ordinary fetch to a local app, with the cookies it already had and the one the redirect set', async () => {
      const result = (await resultOf('/run-redirect')) as { status: number; text: string };

      expect(result.status).toBe(200);
      expect(result.text).toMatch(/^landed cookie=.*\bhop=1\b/u);
    });

    it('keeps a cookie a streamed response sets, and sends it with the next request', async () => {
      // The jar also holds the cookie of the redirect test before it: the new one is in it.
      const result = await resultOf('/run-cookie');

      expect(String(result.whoami)).toContain('sid=abc');
    });

    it('is not fooled by a ticket the page names itself: the one made for it is used, and the server sees none', async () => {
      expect(await resultOf('/run-forged-header')).toEqual({ status: 200, text: 'ticket=none' });
    });

    it('decodes a compressed response, which is how it is counted', async () => {
      expect(await resultOf('/run-gzip')).toEqual({ text: 'compressed text' });
    });

    it('sends the body of a POST and of an XHR', async () => {
      expect(await resultOf('/run-post')).toEqual({
        fetch: 'POST:hello body',
        xhr: 'PUT:xhr body',
      });
    });

    it('leaves cross-origin rules to the browser: allowed with the headers, blocked without', async () => {
      expect(await resultOf('/run-cors')).toEqual({
        allowed: 'cors ok',
        preflighted: 'cors ok',
        noHeaders: 'blocked',
      });
    });

    it('holds a streamed request to the guard, the first address and every redirect', async () => {
      const result = await resultOf('/run-blocked');

      // A refused address is a failed request, a refused hop of a redirect the proxy's own 403.
      expect(result.direct).toBe('blocked');
      expect([403, 'blocked']).toContain(result.redirected);
      expect(api.hits.filter((hit) => hit.includes('blocked-by-the-user'))).toEqual([]);
    });
  },
);
