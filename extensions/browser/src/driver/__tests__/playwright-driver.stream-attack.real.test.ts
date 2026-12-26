import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PageServer } from '../../testing/testing.types.js';
import {
  startPageServer,
  html,
  findSystemBrowser,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const RACE_RUNS = 50;
const RACE_TIMEOUT_MS = 600_000;
const never = new AbortController().signal;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Script that reaches for `base` in every way a page can with a request the proxy could carry. */
const reachesFor = (base: string) => `
  const base = '${base}';
  const fire = (tag) => {
    fetch(base + '/hit-fetch-' + tag, { mode: 'no-cors', keepalive: true }).catch(() => 0);
    const source = new EventSource(base + '/hit-events-' + tag);
    source.onerror = () => source.close();
    const xhr = new XMLHttpRequest();
    xhr.open('GET', base + '/hit-xhr-' + tag);
    xhr.send();
    try { new Worker(URL.createObjectURL(new Blob(["fetch('" + base + "/hit-worker-" + tag + "', { mode: 'no-cors' }).catch(() => 0)"]))); } catch (e) {}
  };`;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'what a page cannot reach through the proxy', executable }),
  () => {
    let decoy: PageServer;
    const events: string[] = [];
    const decoyBase = () => `http://127.0.0.1:${decoy.port}`;
    const lanUrl = (path: string) => `http://lan.test:${world.server.port}${path}`;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => ({
        '/fires-once': html(() => `<script>${reachesFor(decoyBase())} fire('once');</script>`),
        '/fires-forever': html(
          () => `<script>${reachesFor(decoyBase())}
            setInterval(() => fire('tick'), 1);
            for (const event of ['pagehide', 'beforeunload', 'unload', 'visibilitychange']) {
              addEventListener(event, () => fire(event));
            }
          </script>`,
        ),
        '/forges': html(
          () => `<script>
            const proxy = new URLSearchParams(location.search).get('proxy');
            const base = '${decoyBase()}';
            fetch('http://127.0.0.1:' + proxy + '/anything', { headers: { 'x-sheavly-ticket': 'f'.repeat(32) }, mode: 'no-cors' }).catch(() => 0);
            fetch(base + '/forged', { headers: { 'x-sheavly-ticket': 'f'.repeat(32) }, mode: 'no-cors' }).catch(() => 0);
            for (const [rel, path] of [['preconnect', ''], ['prefetch', '/prefetched'], ['prerender', '/prerendered']]) {
              const link = document.createElement('link'); link.rel = rel; link.href = base + path; document.head.append(link);
            }
            new Worker(URL.createObjectURL(new Blob(["try { new WebSocket('ws://127.0.0.1:${decoy.port}/ws-from-worker') } catch (e) {}"])));
          </script>`,
        ),
        '/frame-fires': html(() => `<script>${reachesFor(decoyBase())} fire('frame');</script>`),
        '/local-with-public-frame': html(
          () =>
            `<iframe onload="this.remove()" src="${world.server.url('/frame-fires')}"></iframe>`,
        ),
        '/opens-public-popup': html(
          () => `<script>window.open('${world.server.url('/frame-fires')}')</script>`,
        ),
        '/lan-streams': html(
          () => `<script>
            window.seen = 0;
            const source = new EventSource('${lanUrl('/events')}');
            source.onmessage = () => { window.seen += 1; document.title = 'seen ' + window.seen; };
          </script>`,
        ),
        '/lan-opens-forever': html(
          () => `<script>
            const source = new EventSource('${lanUrl('/forever')}');
            source.onmessage = () => { document.title = 'open'; };
          </script>`,
        ),
        '/forever': (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          response.write('data: hello\n\n');
          response.on('close', () => events.push('closed /forever'));
        },
        '/events': (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/event-stream' });

          let sent = 0;
          const timer = setInterval(() => {
            response.write(`data: ${sent}\n\n`);
            sent += 1;

            if (!(sent >= 6)) {
              return;
            }

            clearInterval(timer);
            response.end();
          }, 100);

          response.on('close', () => clearInterval(timer));
        },
        '/ordered': (_request, response) => {
          events.push('GET /ordered');
          response.end('ordered');
        },
        '/times-of-events': html(
          () => `<script>
            const start = performance.now();
            const times = [];
            const source = new EventSource('/events');
            source.onmessage = () => {
              times.push(Math.round(performance.now() - start));
              document.title = JSON.stringify(times);
              if (times.length === 6) source.close();
            };
          </script>`,
        ),
      }),
    });

    beforeAll(async () => {
      decoy = await startPageServer();
    });

    afterAll(async () => {
      await decoy.close();
    });

    const publicUrl = (path: string) => world.server.url(path);
    const localUrl = (path: string) => world.server.localUrl(path);
    const decoyHits = () =>
      decoy.hits.filter(
        (hit) =>
          hit.startsWith('/hit-') ||
          hit.startsWith('/for') ||
          hit.startsWith('/pre') ||
          hit.startsWith('/ws'),
      );

    async function visit(url: string): Promise<void> {
      await world.page.goto({ url, signal: never }).catch((caughtError: unknown) => caughtError);
    }

    /** What the decoy was asked for over `runs` visits of `from`, each followed by `then`. */
    async function hitsOver(params: {
      from: string;
      then?: string;
      runs: number;
      settleMs: number;
    }): Promise<string[]> {
      const seen: string[] = [];

      for (let run = 0; run < params.runs; run += 1) {
        decoy.hits.length = 0;
        await visit(params.from);
        await pause(40);

        if (params.then !== undefined) {
          await visit(params.then);
        }

        await pause(params.settleMs);
        seen.push(...decoyHits());
      }

      return seen;
    }

    describe('a page that is not on this machine', () => {
      it.each([
        ['public', publicUrl],
        ['local network', lanUrl],
      ])(
        'on a %s address makes no request to this machine, by any kind of request (10 runs)',
        async (_name, at) => {
          expect(await hitsOver({ from: at('/fires-once'), runs: 10, settleMs: 400 })).toEqual([]);
        },
      );

      it(
        'forges no ticket, reaches no proxy, and opens no tunnel by a hint or a worker (10 runs)',
        async () => {
          const processId = world.browser.processId;
          const command = await readFile(`/proc/${processId}/cmdline`, 'utf8');
          const proxyPort = /--proxy-server=http:\/\/127\.0\.0\.1:(\d+)/u.exec(command)?.[1];

          expect(proxyPort).toBeDefined();

          for (const at of [publicUrl, lanUrl, localUrl]) {
            const seen = await hitsOver({
              from: at(`/forges?proxy=${proxyPort}`),
              runs: 10,
              settleMs: 500,
            });

            // A page on this machine may reach the decoy with a plain request of its own, but a
            // hint and a worker socket are not requests the route serves; a page that is not on
            // this machine reaches it with nothing at all.
            const notServed = seen.filter(
              (hit) => hit.startsWith('/prerendered') || hit.startsWith('/ws'),
            );

            expect(at === localUrl ? notServed : seen).toEqual([]);
          }
        },
        RACE_TIMEOUT_MS,
      );
    });

    it(
      'keeps a public frame inside a page on this machine from this machine (100 runs, the frame leaves at once)',
      async () => {
        const seen = await hitsOver({
          from: localUrl('/local-with-public-frame'),
          runs: 100,
          settleMs: 60,
        });

        expect(seen).toEqual([]);
      },
      RACE_TIMEOUT_MS,
    );

    it(
      'keeps a public popup of a page on this machine from this machine (20 runs)',
      async () => {
        expect(
          await hitsOver({ from: localUrl('/opens-public-popup'), runs: 20, settleMs: 300 }),
        ).toEqual([]);
      },
      RACE_TIMEOUT_MS,
    );

    describe('an old page that is still running when the agent goes to this machine', () => {
      it.each([
        ['public', publicUrl],
        ['local network', lanUrl],
      ])(
        'cannot reach it with the requests of a %s page, or on unload (50 runs)',
        async (_name, at) => {
          const seen = await hitsOver({
            from: at('/fires-forever'),
            then: localUrl('/quiet'),
            runs: RACE_RUNS,
            settleMs: 120,
          });

          expect(seen).toEqual([]);
        },
        RACE_TIMEOUT_MS,
      );

      it(
        'ends a stream of the page before the page that replaces it asks for anything',
        async () => {
          for (let run = 0; run < 5; run += 1) {
            events.length = 0;
            await visit(lanUrl('/lan-opens-forever'));
            await pause(400);
            await visit(localUrl('/ordered'));
            await pause(300);
            expect(events).toEqual(['closed /forever', 'GET /ordered']);
          }
        },
        RACE_TIMEOUT_MS,
      );

      it(
        'has its streams ended at once, with the page',
        async () => {
          for (let run = 0; run < 5; run += 1) {
            events.length = 0;
            await visit(lanUrl('/lan-opens-forever'));
            await pause(400);
            expect(events).toEqual([]);
            await visit(localUrl('/quiet'));
            await pause(300);
            expect(events).toEqual(['closed /forever']);
          }
        },
        RACE_TIMEOUT_MS,
      );
    });

    it('streams to a page on the local network from the local network, as the control of these tests', async () => {
      await visit(lanUrl('/lan-streams'));
      await pause(1000);

      const { title } = await world.page.location();

      expect(Number(title.replace('seen ', ''))).toBeGreaterThanOrEqual(3);
    });

    it('does not stream a public address: it is buffered, whole, in Node, and arrives at once', async () => {
      const spread = async (url: string): Promise<number> => {
        await visit(url);
        await pause(1500);

        const times = JSON.parse((await world.page.location()).title) as number[];

        return times.at(-1)! - times[0]!;
      };

      // The same events from the same server: streamed for a page on this machine, buffered public.
      expect(await spread(localUrl('/times-of-events'))).toBeGreaterThanOrEqual(400);
      expect(await spread(publicUrl('/times-of-events'))).toBeLessThan(250);
    });
  },
);
