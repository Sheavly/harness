import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'partitioned cookies on the requests the driver makes', executable }),
  () => {
    const seen: { path: string; cookie: string }[] = [];
    /** What the server saw, by the label of the request, for the cookies of another site. */
    const echoed = new Map<string, string>();
    const at = (host: 'a' | 'b', path: string) =>
      `http://${host}.localhost:${world.server.port}${path}`;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 20_000, requestTimeoutMs: 6000 },
      routes: () => ({
        // A page of one site, which embeds a frame of another that sets a partitioned cookie:
        // the cookie belongs to the partition of this page's site, and to no other.
        '/outer': html(
          () => `<iframe src="http://localhost:${world.server.port}/frame"></iframe>
            <script>addEventListener('message', (event) => { document.title = String(event.data); });</script>`,
        ),
        // It says what cookies it can see, then sets the partitioned one.
        '/frame': html(
          () => `<script>
            parent.postMessage('frame sees [' + document.cookie + ']', '*');
            document.cookie = '__Host-p=1; Secure; Partitioned; SameSite=None; Path=/';
          </script>`,
        ),
        // A page of the other site: its request is answered with a redirect, and the next hop
        // (which the driver makes itself) says what cookies it was sent.
        '/inner': html(
          () => `<script>
            document.cookie = 'plain=1; Path=/';
            fetch('/hop1', { credentials: 'include' })
              .then((answer) => answer.text())
              .then((text) => { document.title = 'hop2 ' + text; });
          </script>`,
        ),
        '/hop1': (_request, response) => {
          response.writeHead(302, { location: '/hop2' });
          response.end();
        },
        '/hop2': (request, response) => {
          seen.push({ path: '/hop2', cookie: request.headers.cookie ?? '' });
          response.writeHead(200, { 'content-type': 'text/plain' });
          response.end(request.headers.cookie ?? 'none');
        },
        // The site b, as the top-level page: it sets a cookie that belongs to the partition of b.
        '/set': html(
          () => `<script>
            document.cookie = 'part=1; Secure; Partitioned; SameSite=None; Path=/';
            document.cookie = 'plain=1; SameSite=None; Secure; Path=/';
            document.title = 'set [' + document.cookie + ']';
          </script>`,
        ),
        // The same, with the cookies set by the headers of the answer, as a server does.
        '/set-by-header': (_request, response) => {
          response.writeHead(200, {
            'content-type': 'text/html',
            'set-cookie': [
              'part=1; Secure; Partitioned; SameSite=None; Path=/',
              'plain=1; Secure; SameSite=None; Path=/',
            ],
          });
          response.end('<title>set [part=1]</title>');
        },
        // The site a, as the top-level page: it reaches b in every way a page can.
        '/probe': html(
          () => `<script>
            const to = (label) => '${at('b', '/echo')}?l=' + label;
            const jobs = [
              () => fetch(to('fetch'), { credentials: 'include' }),
              () => new Promise((resolve) => { const i = new Image(); i.crossOrigin = 'use-credentials'; i.onload = i.onerror = resolve; i.src = to('image'); }),
              () => new Promise((resolve) => { const s = document.createElement('script'); s.onload = s.onerror = resolve; s.src = to('script'); document.head.append(s); }),
              () => { navigator.sendBeacon(to('beacon'), 'x'); },
              () => new Promise((resolve) => { const e = new EventSource(to('events'), { withCredentials: true }); e.onmessage = e.onerror = () => { e.close(); resolve(); }; }),
            ];
            (async () => { for (const job of jobs) { await job(); } await new Promise((r) => setTimeout(r, 400)); document.title = 'done'; })();
          </script>`,
        ),
        '/echo': (request, response) => {
          const label = new URL(request.url ?? '', 'http://x').searchParams.get('l') ?? '';

          echoed.set(label, request.headers.cookie ?? '');
          response.writeHead(200, {
            'content-type': label === 'events' ? 'text/event-stream' : 'application/javascript',
            'access-control-allow-origin': at('a', ''),
            'access-control-allow-credentials': 'true',
          });
          response.end(label === 'events' ? 'data: x\n\n' : '0');
        },
      }),
    });

    async function titleStarts(start: string): Promise<string> {
      for (let waited = 0; waited < 100; waited += 1) {
        const { title } = await world.page.location();

        if (title.startsWith(start)) {
          return title;
        }

        await pause(200);
      }

      return (await world.page.location()).title;
    }

    it('sends no cookie of another partition on a hop it makes itself', async () => {
      seen.length = 0;
      await world.page.goto({ url: world.server.localUrl('/outer'), signal: never });
      await pause(800);
      // The cookie was set, in the partition of this site: the same page sees it on its next visit.
      await world.page.goto({ url: world.server.localUrl('/outer'), signal: never });
      expect(await titleStarts('frame sees')).toBe('frame sees [__Host-p=1]');
      await world.page.goto({
        url: `http://localhost:${world.server.port}/inner`,
        signal: never,
      });

      const title = await titleStarts('hop2');

      // The ordinary cookie goes along, as the request carried one; the other partition's does not.
      expect(title).toBe('hop2 plain=1');
      expect(seen.map((each) => each.cookie)).toEqual(['plain=1']);
    });
    it.each([
      ['a script', '/set'],
      ['the headers of the answer', '/set-by-header'],
    ])(
      'is sent on none of them, the cookie set by %s, when the page is of another site, and the ordinary cookie is',
      async (_name, setter) => {
        echoed.clear();
        await world.page.goto({ url: at('b', setter), signal: never });
        expect(await titleStarts('set')).toContain('part=1');

        await world.page.goto({ url: at('a', '/probe'), signal: never });
        expect(await titleStarts('done')).toBe('done');
        expect([...echoed.keys()].sort()).toEqual(['beacon', 'events', 'fetch', 'image', 'script']);

        for (const [label, cookie] of echoed) {
          expect(cookie, label).toContain('plain=1');
          expect(cookie, label).not.toContain('part=');
        }
      },
      60_000,
    );
  },
);
