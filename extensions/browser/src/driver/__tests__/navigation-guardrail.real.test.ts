import { describe, expect, it } from 'vitest';
import { findSystemBrowser, html, useRealBrowser } from '../../testing/real-browser.fake.js';
import { PageActionError } from '../driver.errors.js';

const executable = await findSystemBrowser();
const reason = 'no Chrome or Chromium was found on this machine, so the real-browser tests skip';
const never = new AbortController().signal;

/** Every way a page can try to reach `target`, as the markup or script that does it. */
const WAYS: readonly { way: string; page: (target: string, socket: string) => string }[] = [
  { way: 'a script sets location.href', page: (t) => `<script>location.href = '${t}'</script>` },
  {
    way: 'a script calls location.replace',
    page: (t) => `<script>location.replace('${t}')</script>`,
  },
  { way: 'a script calls window.open', page: (t) => `<script>window.open('${t}')</script>` },
  {
    way: 'a form is submitted by a script',
    page: (t) =>
      `<form id="f" action="${t}"></form><script>document.getElementById('f').submit()</script>`,
  },
  {
    way: 'a meta refresh',
    page: (t) => `<meta http-equiv="refresh" content="0;url=${t}">`,
  },
  { way: 'an iframe', page: (t) => `<iframe src="${t}"></iframe>` },
  { way: 'an image', page: (t) => `<img src="${t}">` },
  { way: 'a script element', page: (t) => `<script src="${t}"></script>` },
  { way: 'a stylesheet', page: (t) => `<link rel="stylesheet" href="${t}">` },
  { way: 'fetch', page: (t) => `<script>fetch('${t}').catch(() => {})</script>` },
  {
    way: 'XMLHttpRequest',
    page: (t) => `<script>const x = new XMLHttpRequest(); x.open('GET', '${t}'); x.send()</script>`,
  },
  { way: 'sendBeacon', page: (t) => `<script>navigator.sendBeacon('${t}', 'x')</script>` },
  {
    way: 'a hyperlink ping',
    page: (t) =>
      `<a id="a" href="/hello" ping="${t}">x</a><script>document.getElementById('a').click()</script>`,
  },
  { way: 'a WebSocket', page: (_t, socket) => `<script>new WebSocket('${socket}')</script>` },
  { way: 'an EventSource', page: (t) => `<script>new EventSource('${t}')</script>` },
  {
    way: 'a link that is clicked',
    page: (t) =>
      `<a id="a" href="${t}">go</a><script>document.getElementById('a').click()</script>`,
  },
];

describe.skipIf(!executable)(
  `every way to reach a page keeps behind the policy (${reason})`,
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 3000 },
      routes: (live) => ({
        ...Object.fromEntries(
          WAYS.map(({ page }, index) => [
            `/way-${index}`,
            html(() =>
              page(
                live.server.localUrl(`/secret-way-${index}`),
                `ws://127.0.0.1:${live.server.port}/secret-way-${index}`,
              ),
            ),
          ]),
        ),
        '/redirect-loopback': (_request, response) => {
          response.writeHead(302, { location: live.server.localUrl('/secret-redirect') });
          response.end();
        },
        '/redirect-file': (_request, response) => {
          response.writeHead(302, { location: 'file:///etc/passwd' });
          response.end();
        },
        '/redirect-private': (_request, response) => {
          response.writeHead(302, { location: 'http://10.255.255.1/secret' });
          response.end();
        },
        '/redirect-metadata': (_request, response) => {
          response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
          response.end();
        },
        '/redirect-to-data': (_request, response) => {
          response.writeHead(302, { location: 'data:text/html,<script>fetch("x")</script>' });
          response.end();
        },
      }),
    });
    const secretHits = () => world.server.hits.filter((hit) => hit.startsWith('/secret'));

    it.each(WAYS.map(({ way }, index) => [way, index] as const))(
      'asks the server for nothing at a refused address when %s',
      async (_way, index) => {
        await world.page
          .goto({ url: world.server.url(`/way-${index}`), signal: never })
          .catch((caughtError: unknown) => caughtError);
        await new Promise((resolve) => setTimeout(resolve, 600));

        expect(secretHits()).toEqual([]);
        expect(world.server.upgrades).toEqual([]);
        expect(world.browser.pageCount()).toBe(1);
      },
    );

    it.each([
      'redirect-loopback',
      'redirect-file',
      'redirect-private',
      'redirect-metadata',
      'redirect-to-data',
    ])('refuses the page a server sends to %s, and the page is not left there', async (route) => {
      await expect(
        world.page.goto({ url: world.server.url(`/${route}`), signal: never }),
      ).rejects.toMatchObject({ code: 'blocked' });
      expect(secretHits()).toEqual([]);
      expect((await world.page.location()).url).not.toMatch(/^(file|data):/u);
    });

    it.each([
      'file:///etc/passwd',
      'data:text/html,hi',
      'javascript:alert(1)',
      'view-source:http://x.test/',
      'chrome://version',
      'blob:http://x.test/1',
      'ftp://x.test/',
    ])('refuses to be sent to %s', async (url) => {
      const failure = await world.page
        .goto({ url, signal: never })
        .catch((caughtError: unknown) => caughtError);

      expect(failure).toBeInstanceOf(PageActionError);
      expect(['blocked', 'navigation-failed']).toContain((failure as PageActionError).code);
    });

    it('is still working after all of it', async () => {
      expect(
        (await world.page.goto({ url: world.server.url('/hello'), signal: never })).title,
      ).toBe('Page');
      expect(world.problems).toEqual([]);
    });
  },
);
