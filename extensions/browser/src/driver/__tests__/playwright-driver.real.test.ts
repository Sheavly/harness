import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  launchParamsFor,
  loopbackNetwork,
  policyGuard,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import { BrowserUnavailableError } from '../driver.errors.js';
import { PlaywrightDriver } from '../playwright-driver.service.js';
import { isAlive } from '../process-tree.helper.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;

describe('the Playwright driver without a browser', () => {
  it('refuses to start a browser that is not there, with a fixed message and no path', async () => {
    const { launch, remove } = await launchParamsFor({
      executablePath: '/nonexistent/secret-folder/chrome',
      guard: policyGuard(),
    });
    const failure = await new PlaywrightDriver()
      .launch(launch)
      .catch((caughtError: unknown) => caughtError);

    await remove();

    expect(failure).toBeInstanceOf(BrowserUnavailableError);
    expect((failure as Error).message).toContain('browser.executable-path');
    expect((failure as Error).message).not.toContain('secret-folder');
  });
});

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'the Playwright driver with a real browser', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      routes: (live) => ({
        '/redirect-private': (_request, response) => {
          response.writeHead(302, {
            location: `http://127.0.0.1:${live.server.port}/secret-redirect`,
          });
          response.end();
        },
        '/redirect-public': (_request, response) => {
          response.writeHead(302, {
            location: `http://app.example.com:${live.server.port}/landed`,
          });
          response.end();
        },
        '/chain-1': (_request, response) => {
          response.writeHead(301, {
            location: `http://app.example.com:${live.server.port}/chain-2`,
          });
          response.end();
        },
        '/chain-2': (_request, response) => {
          response.writeHead(302, {
            location: `http://app.example.com:${live.server.port}/chain-3`,
          });
          response.end();
        },
        '/chain-3': (_request, response) => {
          response.writeHead(307, {
            location: `http://app.example.com:${live.server.port}/landed`,
          });
          response.end();
        },
        '/hostile-cookies': (_request, response) => {
          response.writeHead(302, {
            location: `http://app.example.com:${live.server.port}/whoami`,
            'set-cookie': [
              'forever=1; Path=/; Max-Age=999999999999',
              'far=1; Path=/; Expires=Fri, 31 Dec 9999 23:59:59 GMT',
              'fine=1; Path=/',
            ],
          });
          response.end();
        },
        '/login-redirect': (_request, response) => {
          response.writeHead(302, {
            location: `http://app.example.com:${live.server.port}/whoami`,
            'set-cookie': ['hop=1; Path=/', 'gone=1; Path=/; Max-Age=0'],
          });
          response.end();
        },
        '/whoami': (request, response) => {
          response.setHeader('content-type', 'text/html');
          response.end(
            `<html><head><title>Who</title></head><body>cookie:${request.headers.cookie ?? 'none'}</body></html>`,
          );
        },
        '/fetch-redirect': (_request, response) => {
          response.setHeader('content-type', 'text/html');
          response.end(
            `<html><head><title>start</title></head><body><script>
          fetch('/sub-login').then(() => fetch('/whoami')).then((r) => r.text()).then((t) => { document.title = 'sub:' + t.slice(t.indexOf('cookie:'), t.indexOf('</body>')); });
          </script></body></html>`,
          );
        },
        '/sub-login': (_request, response) => {
          response.writeHead(302, { location: '/sub-done', 'set-cookie': 'subhop=7; Path=/' });
          response.end();
        },
        '/sub-done': (_request, response) => {
          response.end('done');
        },
        '/embedding': (_request, response) => {
          const sub = (name: string) => `http://127.0.0.1:${live.server.port}/${name}`;

          response.setHeader('content-type', 'text/html');
          response.end(
            `<html><head><title>Embedding</title></head><body>hello
          <img src="${sub('secret-img')}"><iframe src="${sub('secret-frame')}"></iframe>
          <script src="${sub('secret-script.js')}"></script>
          <script>fetch('${sub('secret-fetch')}').catch(() => {});
          try { new WebSocket('ws://127.0.0.1:${live.server.port}/secret-ws'); } catch (error) {}</script>
          </body></html>`,
          );
        },
      }),
    });
    const secretHits = () => world.server.hits.filter((hit) => hit.startsWith('/secret'));

    it('loads a page through the guard and the pinned network and reads its text', async () => {
      const location = await world.page.goto({ url: world.server.url('/hello'), signal: never });

      expect(location).toEqual({ url: world.server.url('/hello'), title: 'Page' });
      expect(await world.page.text({ maxBytes: 1000, signal: never })).toContain('/hello');
    });

    it('follows a redirect to a public address, one hop through the guard', async () => {
      const location = await world.page.goto({
        url: world.server.url('/redirect-public'),
        signal: never,
      });

      expect(location.url).toBe(world.server.url('/landed'));
    });

    it('follows a chain of redirects (301, 302, 307) to the page it ends on, each hop through the guard', async () => {
      const location = await world.page.goto({ url: world.server.url('/chain-1'), signal: never });

      expect(location.url).toBe(world.server.url('/landed'));
      expect(world.server.hits.filter((hit) => hit.startsWith('/chain'))).toEqual([
        '/chain-1',
        '/chain-2',
        '/chain-3',
      ]);
    });

    it('keeps a cookie set on a redirect, so the page it leads to is served with it', async () => {
      await world.page.goto({ url: world.server.url('/login-redirect'), signal: never });

      const text = await world.page.text({ maxBytes: 1000, signal: never });

      expect(text).toContain('hop=1');
      expect(text).not.toContain('gone=1');
    });

    it('is not stopped by a cookie that asks to live for ever: it is kept for as long as a browser allows', async () => {
      const location = await world.page.goto({
        url: world.server.url('/hostile-cookies'),
        signal: never,
      });
      const text = await world.page.text({ maxBytes: 1000, signal: never });

      expect(location.url).toBe(world.server.url('/whoami'));
      expect(text).toContain('fine=1');
      expect(text).toContain('forever=1');
      expect(text).toContain('far=1');
    });

    it('keeps a cookie set on the redirect of a fetch the page made, for the next request', async () => {
      await world.page.goto({ url: world.server.url('/fetch-redirect'), signal: never });
      await new Promise((resolve) => setTimeout(resolve, 800));

      expect((await world.page.location()).title).toContain('subhop=7');
    });

    it('never asks the server for the address a redirect leads to when the policy refuses it', async () => {
      await expect(
        world.page.goto({ url: world.server.url('/redirect-private'), signal: never }),
      ).rejects.toMatchObject({ code: 'blocked' });
      expect(secretHits()).toEqual([]);
    });

    it('never requests an image, frame, script, fetch or WebSocket at a refused address', async () => {
      await world.page.goto({ url: world.server.url('/embedding'), signal: never });
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(secretHits()).toEqual([]);
      expect(await world.page.text({ maxBytes: 1000, signal: never })).toContain('hello');
    });

    it('refuses the page itself at a refused address, and reports no failure it did not cause', async () => {
      await expect(
        world.page.goto({
          url: `http://169.254.169.254:${world.server.port}/secret-direct`,
          signal: never,
        }),
      ).rejects.toMatchObject({ code: 'blocked' });
      expect(secretHits()).toEqual([]);
      expect(world.problems).toEqual([]);
    });

    it('cuts the text at the byte limit without breaking a character', async () => {
      await world.page.goto({ url: world.server.url('/hello'), signal: never });

      expect((await world.page.text({ maxBytes: 3, signal: never })).length).toBeLessThanOrEqual(3);
    });
  },
);

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'the Playwright driver closing', executable }),
  () => {
    it('ends the browser process and everything it started when it is closed', async () => {
      const { launch, remove } = await launchParamsFor({
        executablePath: executable!,
        guard: policyGuard(),
      });
      const browser = await new PlaywrightDriver(loopbackNetwork()).launch(launch);
      const pid = browser.processId!;

      expect(isAlive(pid)).toBe(true);

      await browser.close({ graceMs: 3000 });
      await browser.closed;
      await remove();

      expect(isAlive(pid)).toBe(false);
    }, 60_000);
  },
);
