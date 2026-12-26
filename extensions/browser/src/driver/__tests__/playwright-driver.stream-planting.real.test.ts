import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;

type Reply = (request: IncomingMessage, response: ServerResponse) => void;

/** What another origin could do to the page's origin by the headers of an answer it gave. */
const ACTING = {
  'clear-site-data': '"cookies"',
  'strict-transport-security': 'max-age=31536000',
  refresh: '5;url=/',
  link: '</x>; rel=preload',
};

/**
 * A local page (`127.0.0.1`) fetches from its own server and from the same server under another
 * name (`localhost`, another origin), through the proxy of streamed responses. What the other origin
 * sets must not end in the jar of the page's origin: the browser reads the answer as the answer of
 * the address the page asked.
 */
describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a streamed fetch redirected to another origin', executable }),
  () => {
    const here = (target: string) => `http://127.0.0.1:${world.server.port}${target}`;
    const there = (target: string) => `http://localhost:${world.server.port}${target}`;
    const redirect =
      (to: () => string): Reply =>
      (request, response) => {
        response.writeHead(302, { location: to(), ...allowing(request) });
        response.end();
      };
    const allowing = (request: IncomingMessage) => ({
      'access-control-allow-origin': request.headers.origin ?? '',
      'access-control-allow-credentials': 'true',
    });
    const answering =
      (headers: Record<string, string>): Reply =>
      (request, response) => {
        response.writeHead(200, { 'content-type': 'text/plain', ...allowing(request), ...headers });
        response.end('ok');
      };
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000 },
      routes: () => ({
        '/set': answering({ 'set-cookie': 'sess=SECRET; Path=/' }),
        '/whoami': (request, response) => {
          response.setHeader('content-type', 'text/plain');
          response.end(`cookie=${request.headers.cookie ?? ''}`);
        },
        '/r/leave': redirect(() => there('/hop/set')),
        '/hop/set': answering({ 'set-cookie': 'fromB=1; Path=/', ...ACTING }),
        '/r/back': redirect(() => there('/hop/back')),
        '/hop/back': redirect(() => here('/final/back')),
        '/final/back': answering({ 'set-cookie': 'returned=1; Path=/', ...ACTING }),
        '/r/stay': redirect(() => here('/final/stay')),
        '/final/stay': answering({ 'set-cookie': 'kept=1; Path=/' }),
        '/page': html(
          () => `<script>
            (async () => {
              const out = {};
              for (const name of ['leave', 'back', 'stay']) {
                out[name] = await fetch('/r/' + name, { credentials: 'include' }).then((r) => r.text(), () => 'failed');
              }
              out.cookies = await fetch('/whoami').then((r) => r.text());
              document.body.textContent = 'RESULT:' + JSON.stringify(out);
            })();
          </script>`,
        ),
      }),
    });

    async function ranPage(): Promise<Record<string, string>> {
      await world.page.goto({ url: here('/page'), signal: never });

      const written = await vi.waitFor(
        async () => {
          const text = await world.page.text({ maxBytes: 5000, signal: never });

          if (!text.startsWith('RESULT:')) {
            throw new Error('the page wrote no result yet');
          }

          return text.slice('RESULT:'.length);
        },
        { timeout: 8000, interval: 100 },
      );

      return JSON.parse(written) as Record<string, string>;
    }

    it('plants no cookie of another origin on the page, keeps a cookie of a chain that stayed, and keeps what the page had', async () => {
      await world.page.goto({ url: here('/set'), signal: never });

      const result = await ranPage();

      // The fetches themselves are read (the other origin allowed the page).
      expect(result).toMatchObject({ leave: 'ok', back: 'ok', stay: 'ok' });
      // `sess` survives the `Clear-Site-Data` of the other origin, `kept` is the chain that stayed.
      expect(result.cookies).toContain('sess=SECRET');
      expect(result.cookies).toContain('kept=1');
      expect(result.cookies).not.toMatch(/fromB|returned/u);
    }, 30_000);
  },
);
