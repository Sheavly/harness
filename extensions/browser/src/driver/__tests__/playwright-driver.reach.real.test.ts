import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  startPageServer,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import { clickOnce, element } from '../../testing/page-calls.fake.js';

const never = new AbortController().signal;
const executable = await findSystemBrowser();
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What stands for what, with no internet: the page server answers under a public-looking name
 * (`app.example.com`, which the policy reads as public) and under `127.0.0.1` (loopback); the decoy
 * is a second server on its own loopback port, standing for a local development server. The test
 * network sends every name to this machine, so only the guard keeps a public page from the decoy.
 */
describe.skipIf(!executable)(
  realBrowserTitle({ title: 'who may reach this machine', executable }),
  () => {
    let decoy: PageServer;
    const decoyUrl = (target: string) => `http://127.0.0.1:${decoy.port}${target}`;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => {
        const pages: Record<string, ReturnType<typeof html>> = {
          '/img': html(() => `<img src="${decoyUrl('/t-img')}">`),
          '/fetch': html(
            () => `<script>
            fetch('${decoyUrl('/t-fetch')}', { mode: 'no-cors' }).catch(() => undefined);
            navigator.sendBeacon('${decoyUrl('/t-beacon')}', 'x');
            const events = new EventSource('${decoyUrl('/t-events')}');
            events.onerror = () => events.close();
            new WebSocket('ws://127.0.0.1:${decoy.port}/t-ws');
            new Worker(URL.createObjectURL(new Blob(["fetch('${decoyUrl('/t-worker')}', { mode: 'no-cors' })"])));
          </script>`,
          ),
          '/iframe': html(() => `<iframe src="${decoyUrl('/t-iframe')}"></iframe>`),
          '/link': html(() => `<a id="a" href="${decoyUrl('/t-link')}">x</a>`),
          '/location': html(() => `<script>location.href = '${decoyUrl('/t-location')}'</script>`),
          '/form': html(
            () =>
              `<form id="f" action="${decoyUrl('/t-form')}" method="post"><input name="a"><button type="submit">go</button></form>`,
          ),
          '/meta': html(() => `<meta http-equiv="refresh" content="0;url=${decoyUrl('/t-meta')}">`),
          '/open': html(() => `<script>window.open('${decoyUrl('/t-open')}')</script>`),
          '/redirect': (_request, response) => {
            response.writeHead(302, { location: decoyUrl('/t-redirect') });
            response.end();
          },
          '/to-public-then-local': (_request, response) => {
            response.writeHead(302, { location: world.server.url('/redirect') });
            response.end();
          },
          // A local page with a public frame that tries every way back to this machine.
          '/frame-top': html(() => `<script>top.location = '${decoyUrl('/t-top')}'</script>`),
          '/frame-img': html(() => `<img src="${decoyUrl('/t-frame-img')}">`),
          '/frame-fetch': html(
            () => `<script>fetch('${decoyUrl('/t-frame-fetch')}', { mode: 'no-cors' })</script>`,
          ),
          '/frame-parent': html(
            () => `<script>parent.location = '${decoyUrl('/t-parent')}'</script>`,
          ),
          // Windows: a page opens a public popup, which tries to send the opener to this machine.
          '/open-popup': html(
            () => `<script>window.open('${world.server.url('/popup-sends-opener')}')</script>`,
          ),
          '/popup-sends-opener': html(
            () => `<script>opener.location = '${decoyUrl('/t-popup-opener')}'</script>`,
          ),
          '/open-named': html(
            () =>
              `<script>window.name = 'main'; window.open('${world.server.url('/popup-sends-named')}')</script>`,
          ),
          '/popup-sends-named': html(
            () => `<script>window.open('${decoyUrl('/t-named')}', 'main')</script>`,
          ),
          '/open-form': html(
            () =>
              `<script>window.name = 'main'; window.open('${world.server.url('/popup-posts')}')</script>`,
          ),
          '/popup-posts': html(
            () =>
              `<form id="f" action="${decoyUrl('/t-form-target')}" method="post" target="main"><input name="a" value="secret"></form><script>document.getElementById('f').submit()</script>`,
          ),
          '/open-chain': html(
            () => `<script>window.open('${world.server.url('/popup-opens-popup')}')</script>`,
          ),
          '/popup-opens-popup': html(
            () => `<script>window.open('${world.server.url('/second-popup')}')</script>`,
          ),
          '/second-popup': html(
            () => `<script>opener.opener.location = '${decoyUrl('/t-second')}'</script>`,
          ),
          '/frame-removes-itself': html(
            () =>
              `<iframe onload="this.remove()" src="${world.server.url('/frame-top')}"></iframe>`,
          ),
          '/frame-fetches-and-leaves': html(
            () =>
              `<iframe onload="this.remove()" src="${world.server.url('/frame-fetch')}"></iframe>`,
          ),
          '/lan-open-popup': html(
            () => `<script>window.open('${world.server.url('/popup-sends-lan-opener')}')</script>`,
          ),
          '/popup-sends-lan-opener': html(
            () => `<script>opener.location = '${decoyUrl('/t-from-lan')}'</script>`,
          ),
          '/local-open-popup-to-lan': html(
            () => `<script>window.open('${world.server.url('/popup-sends-to-lan')}')</script>`,
          ),
          '/popup-sends-to-lan': html(
            () =>
              `<script>opener.location = 'http://lan.test:${world.server.port}/lan-landing'</script>`,
          ),
          '/local-with-top-frame': html(
            () => `<iframe src="${world.server.url('/frame-top')}"></iframe>`,
          ),
          '/local-with-img-frame': html(
            () => `<iframe src="${world.server.url('/frame-img')}"></iframe>`,
          ),
          '/local-with-fetch-frame': html(
            () => `<iframe src="${world.server.url('/frame-fetch')}"></iframe>`,
          ),
          '/local-with-parent-frame': html(
            () => `<iframe src="${world.server.url('/frame-parent')}"></iframe>`,
          ),
          '/local-with-data-frame': html(
            () => `<iframe src="data:text/html,<img src='${decoyUrl('/t-data')}'>"></iframe>`,
          ),
          '/local-with-sandbox-frame': html(
            () => `<iframe sandbox src="${world.server.localUrl('/img')}"></iframe>`,
          ),
          // A local page using another local port: its own API.
          '/api-client': html(
            () => `<img src="${decoyUrl('/own-img')}"><script>
            fetch('${decoyUrl('/own-fetch')}', { mode: 'no-cors' }).catch(() => undefined);
          </script>`,
          ),
          '/local-link': html(() => `<a id="a" href="${decoyUrl('/own-link')}">x</a>`),
          '/local-redirect': (_request, response) => {
            response.writeHead(302, { location: decoyUrl('/own-redirect') });
            response.end();
          },
        };

        return pages;
      },
    });

    beforeAll(async () => {
      decoy = await startPageServer();
    });

    afterAll(async () => {
      await decoy.close();
    });

    const publicUrl = (target: string) => world.server.url(target);
    const localUrl = (target: string) => world.server.localUrl(target);

    /** Clicks the first element of `role` the page shows, by the reference its snapshot gave it. */
    async function clickFirst(role: string): Promise<void> {
      const tree = await world.page.snapshot({ maxBytes: 20_000, signal: never });
      const ref = new RegExp(`${role}[^\\n]*\\[ref=(\\w+)\\]`, 'u').exec(tree)?.[1];

      expect(ref, `the page shows a ${role} to click`).toBeDefined();
      await world.page
        .click({ target: element(ref!), options: clickOnce(), signal: never })
        .catch((caughtError: unknown) => caughtError);
    }

    /** Visits `url` from the agent, lets the page run, and says which paths of the decoy were asked for. */
    async function decoyHitsAfter(params: {
      url: string;
      act?: () => Promise<unknown>;
      settleMs?: number;
    }): Promise<string[]> {
      decoy.hits.length = 0;
      await world.page
        .goto({ url: params.url, signal: never })
        .catch((caughtError: unknown) => caughtError);
      await params.act?.();
      await settle(params.settleMs ?? 1200);

      return [...decoy.hits];
    }

    /** Visits `url` again and again, so a race that is lost nine times in ten is still seen. */
    async function decoyHitsOverRuns(url: string): Promise<string[]> {
      const seen: string[] = [];

      for (let run = 0; run < 10; run += 1) {
        seen.push(...(await decoyHitsAfter({ url, settleMs: 500 })));
      }

      return seen;
    }

    describe('a window on the local network (ten runs)', () => {
      const lanUrl = (target: string) => `http://lan.test:${world.server.port}${target}`;

      it('is never sent to this machine by a public popup it opened', async () => {
        expect(await decoyHitsOverRuns(lanUrl('/lan-open-popup'))).toEqual([]);
      });

      it('never sends a window of this machine to the local network by a public popup', async () => {
        world.server.hits.length = 0;
        await decoyHitsOverRuns(localUrl('/local-open-popup-to-lan'));

        expect(world.server.hits.filter((hit) => hit === '/lan-landing')).toEqual([]);
      });
    });

    describe('a window or a frame that comes and goes (ten runs each)', () => {
      it.each([
        ['a public popup sends its opener to this machine', '/open-popup'],
        ['a public popup retargets a named window', '/open-named'],
        ['a public popup posts a form into a named window', '/open-form'],
        ['a public popup opens a second popup that sends the first opener', '/open-chain'],
        ['a public frame sends the top page and removes itself', '/frame-removes-itself'],
        ['a public frame fetches and removes itself', '/frame-fetches-and-leaves'],
      ])('never reaches this machine when %s', async (_name, route) => {
        expect(await decoyHitsOverRuns(localUrl(route))).toEqual([]);
      });
    });

    describe('a public page', () => {
      it.each([
        ['an image', '/img'],
        ['a fetch, a beacon, an event stream, a WebSocket and a worker', '/fetch'],
        ['a frame', '/iframe'],
        ['a script that sets location', '/location'],
        ['a meta refresh', '/meta'],
        ['window.open', '/open'],
        ['a redirect of the visit itself', '/redirect'],
        ['a redirect that passes through a public address first', '/to-public-then-local'],
      ])('never reaches this machine with %s', async (_name, route) => {
        expect(await decoyHitsAfter({ url: publicUrl(route) })).toEqual([]);
      });

      it('never reaches this machine with a click on a link', async () => {
        const hits = await decoyHitsAfter({
          url: publicUrl('/link'),
          act: () => clickFirst('link'),
        });

        expect(hits).toEqual([]);
      });

      it('never reaches this machine with a submitted form', async () => {
        const hits = await decoyHitsAfter({
          url: publicUrl('/form'),
          act: () => clickFirst('button'),
        });

        expect(hits).toEqual([]);
      });
    });

    describe('a public frame inside a page on this machine', () => {
      it.each([
        ['sets the location of the top page', '/local-with-top-frame'],
        ['sets the location of its parent', '/local-with-parent-frame'],
        ['loads an image', '/local-with-img-frame'],
        ['makes a fetch', '/local-with-fetch-frame'],
      ])('never reaches this machine when it %s', async (_name, route) => {
        expect(await decoyHitsAfter({ url: localUrl(route) })).toEqual([]);
      });

      it('never reaches this machine from a data: frame, whose origin cannot be told', async () => {
        expect(await decoyHitsAfter({ url: localUrl('/local-with-data-frame') })).toEqual([]);
      });

      it('does not let a sandboxed frame of a page on this machine reach further than the page', async () => {
        // The frame is a page of this machine too: what it loads is the decoy, which its parent could.
        const hits = await decoyHitsAfter({ url: localUrl('/local-with-sandbox-frame') });

        expect(hits).toEqual(['/t-img']);
      });
    });

    describe('a page on this machine', () => {
      it('reaches its own API on another port: an image and a fetch', async () => {
        const hits = await decoyHitsAfter({ url: localUrl('/api-client') });

        expect(hits.sort()).toEqual(['/own-fetch', '/own-img']);
      });

      it('follows a redirect from one local port to another', async () => {
        const hits = await decoyHitsAfter({ url: localUrl('/local-redirect') });

        expect(hits).toEqual(['/own-redirect']);
      });

      it('goes to another local port with a click on a link', async () => {
        const hits = await decoyHitsAfter({
          url: localUrl('/local-link'),
          act: () => clickFirst('link'),
        });

        expect(hits).toEqual(['/own-link']);
      });
    });

    it('lets the agent open a page on this machine itself', async () => {
      decoy.hits.length = 0;

      const location = await world.page.goto({
        url: decoyUrl('/opened-by-the-agent'),
        signal: never,
      });

      expect(location.url).toBe(decoyUrl('/opened-by-the-agent'));
      expect(decoy.hits).toEqual(['/opened-by-the-agent']);
    });
  },
);
