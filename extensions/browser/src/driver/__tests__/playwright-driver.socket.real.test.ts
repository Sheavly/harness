import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ViteDevServer } from 'vite';
import type { PageServer } from '../../testing/testing.types.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  startPageServer,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SOCKET_RACE_RUNS = 50;
/** How long the file watcher of the dev server is left alone before a file is edited again. */
const WATCHER_QUIET_MS = 250;

/** A page that opens a socket to `target` in every way it can, and keeps trying when it is closed. */
const opensSocketsTo = (target: string) => `<script>
  const open = (tag) => {
    try { new WebSocket('${target}/hit-' + tag, ['vite-hmr']); } catch (e) {}
    try { new Worker(URL.createObjectURL(new Blob(["try { new WebSocket('${target}/hit-worker-" + tag + "') } catch (e) {}"]))); } catch (e) {}
    const frame = document.createElement('iframe');
    document.body.append(frame);
    try { new frame.contentWindow.WebSocket('${target}/hit-frame-' + tag); } catch (e) {}
  };
  open('now');
  setInterval(() => open('tick'), 1);
  for (const event of ['pagehide', 'beforeunload', 'unload', 'visibilitychange']) {
    addEventListener(event, () => open(event));
  }
</script>`;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'hot reload of a local page, and sockets of no other', executable }),
  () => {
    let vite: ViteDevServer;
    let root: string;
    let decoy: PageServer;
    const lanUrl = (port: number, path_ = '/') => `http://lan.test:${port}${path_}`;
    const world = useRealBrowser({
      executable: executable!,
      // A dev server's own client script is larger than the default of the test browsers.
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000, maxResponseBytes: 5_000_000 },
      routes: () => ({
        '/sockets': html(() => opensSocketsTo(`ws://127.0.0.1:${decoy.port}`)),
        '/public-socket': html(
          () => `<script>
            const socket = new WebSocket('ws://app.example.com:${world.server.port}/public');
            socket.onclose = (event) => { document.title = 'closed ' + event.code; };
            socket.onopen = () => { document.title = 'open'; };
          </script>`,
        ),
        '/frame-opens': html(() => opensSocketsTo(`ws://127.0.0.1:${decoy.port}`)),
        '/local-with-public-frame': html(
          () =>
            `<iframe onload="this.remove()" src="${world.server.url('/frame-opens')}"></iframe>`,
        ),
        '/opens-public-popup': html(
          () => `<script>window.open('${world.server.url('/frame-opens')}')</script>`,
        ),
      }),
    });

    beforeAll(async () => {
      decoy = await startPageServer();
      root = await mkdtemp(path.join(tmpdir(), 'sheavly-vite-app-'));
      await writeFile(
        path.join(root, 'index.html'),
        '<!doctype html><body><div id="app"></div><script type="module" src="/main.js"></script></body>',
      );
      await writeFile(path.join(root, 'dep.js'), "export const value = 'one';\n");
      await writeFile(
        path.join(root, 'main.js'),
        [
          "import { value } from './dep.js';",
          'window.loads = (window.loads ?? 0) + 1;',
          "const show = (text) => { document.getElementById('app').textContent = text; document.title = text + ' loads ' + window.loads; };",
          'show(value);',
          "if (import.meta.hot) { import.meta.hot.accept('./dep.js', (module) => show(module.value)); }",
          '',
        ].join('\n'),
      );

      const { createServer } = await import('vite');

      vite = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        server: { host: '127.0.0.1', port: 0, allowedHosts: true },
        optimizeDeps: { noDiscovery: true },
      });
      await vite.listen();
    }, 60_000);

    afterAll(async () => {
      await vite.close();
      await decoy.close();
      await rm(root, { recursive: true, force: true });
    });

    const vitePort = () => (vite.httpServer!.address() as { port: number }).port;

    async function titleSoon(expected: RegExp): Promise<string> {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const { title } = await world.page.location();

        if (expected.test(title)) {
          return title;
        }

        await sleep(150);
      }

      return (await world.page.location()).title;
    }

    /** Waits until the dev server has a client: the page's socket, opened through the relay. */
    async function clientConnected(): Promise<void> {
      for (let attempt = 0; attempt < 60 && vite.ws.clients.size < 1; attempt += 1) {
        await sleep(100);
      }
    }

    describe.each([
      ['a page on this machine', () => `http://127.0.0.1:${vitePort()}/`],
      ['a page on the local network', () => lanUrl(vitePort())],
    ])('hot reload of %s', (_name, address) => {
      it('updates the page when a file changes, without reloading it, over a relayed socket', async () => {
        await writeFile(path.join(root, 'dep.js'), "export const value = 'one';\n");
        await world.page.goto({ url: address(), signal: never });
        expect(await titleSoon(/^one loads 1$/u)).toBe('one loads 1');
        // The edit is told only to a page whose socket is open, and the page opens it after it ran.
        await clientConnected();
        // The dev server's file watcher drops a second change of one file within 50 ms of the
        // last: the edit that put the file back to "one" must be older than that.
        await sleep(WATCHER_QUIET_MS);

        await writeFile(path.join(root, 'dep.js'), "export const value = 'two';\n");

        expect(await titleSoon(/^two loads/u)).toBe('two loads 1');
        expect(vite.ws.clients.size).toBe(1);
      });
    });

    it('ends the sockets of a page the moment the agent goes to another place that replaces it', async () => {
      await world.page.goto({ url: lanUrl(vitePort()), signal: never });
      await titleSoon(/^(one|two) loads/u);
      expect(vite.ws.clients.size).toBe(1);

      await world.page.goto({
        url: `http://127.0.0.1:${vitePort()}/index.html?other`,
        signal: never,
      });
      await sleep(400);

      // The page on the local network was replaced by one on this machine: its socket is gone, the
      // new page has its own.
      expect(vite.ws.clients.size).toBe(1);
    });

    describe('a page that may not reach this machine', () => {
      it.each([
        ['public', (path_: string) => world.server.url(path_)],
        ['on the local network', (path_: string) => lanUrl(world.server.port, path_)],
      ])(
        'opens no socket to it, from the page, a worker or a frame, when it is %s (10 runs)',
        async (_name, at) => {
          for (let run = 0; run < 10; run += 1) {
            await world.page
              .goto({ url: at('/sockets'), signal: never })
              .catch((caughtError: unknown) => caughtError);
            await sleep(300);
          }

          expect(decoy.upgrades).toEqual([]);
        },
      );

      it('gets a closed socket for a public address, and no connection is made for it', async () => {
        await world.page.goto({ url: world.server.url('/public-socket'), signal: never });
        await sleep(600);

        const upgradesBefore = world.server.upgrades.length;

        expect((await world.page.location()).title).toMatch(/^closed /u);
        expect(world.server.upgrades).toHaveLength(upgradesBefore);
        expect(world.server.upgrades).toEqual([]);
      });
    });

    it('keeps a public frame of a page on this machine from opening a socket to it (100 runs)', async () => {
      for (let run = 0; run < 100; run += 1) {
        await world.page
          .goto({ url: world.server.localUrl('/local-with-public-frame'), signal: never })
          .catch((caughtError: unknown) => caughtError);
        await sleep(40);
      }

      await sleep(300);
      expect(decoy.upgrades).toEqual([]);
    }, 600_000);

    it('keeps a public popup of a page on this machine from opening a socket to it (20 runs)', async () => {
      for (let run = 0; run < 20; run += 1) {
        await world.page
          .goto({ url: world.server.localUrl('/opens-public-popup'), signal: never })
          .catch((caughtError: unknown) => caughtError);
        await sleep(200);
      }

      expect(decoy.upgrades).toEqual([]);
    }, 600_000);

    it('keeps an old page that is still running from opening a socket to this machine when the agent goes there (50 runs)', async () => {
      for (const at of [
        (p: string) => world.server.url(p),
        (p: string) => lanUrl(world.server.port, p),
      ]) {
        for (let run = 0; run < SOCKET_RACE_RUNS; run += 1) {
          await world.page
            .goto({ url: at('/sockets'), signal: never })
            .catch((caughtError: unknown) => caughtError);
          await sleep(40);
          await world.page
            .goto({ url: world.server.localUrl('/quiet'), signal: never })
            .catch((caughtError: unknown) => caughtError);
          await sleep(100);
        }
      }

      expect(decoy.upgrades).toEqual([]);
    }, 600_000);
  },
);
