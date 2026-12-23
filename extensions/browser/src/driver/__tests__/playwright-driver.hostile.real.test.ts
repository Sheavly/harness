import { readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  startPageServer,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import type { DriverPage } from '../browser-driver.types.js';
import { DownloadRefusedError } from '../driver.errors.js';

const executable = await findSystemBrowser();
const reason = 'no Chrome or Chromium was found on this machine, so the real-browser tests skip';
const never = new AbortController().signal;

/** Calls `check` until it is true; the page's scripts run on their own schedule. */
async function eventually(check: () => Promise<boolean>, timeoutMs = 8000): Promise<void> {
  const deadline = performance.now() + timeoutMs;

  while (!(await check())) {
    if (performance.now() > deadline) {
      throw new Error('timed out waiting');
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Every file in the profile and in the temp folders of the browser and its driver that holds `text`. */
async function filesHolding(params: { text: string; profileDir: string }): Promise<string[]> {
  const temp = await readdir(tmpdir(), { withFileTypes: true });
  const roots = [
    params.profileDir,
    ...temp
      .filter(
        (entry) =>
          entry.isDirectory() && /^(playwright|\.org\.chromium|\.com\.google)/u.test(entry.name),
      )
      .map((entry) => path.join(tmpdir(), entry.name)),
  ];
  const holding: string[] = [];

  for (const root of roots) {
    for (const file of await whileThere(() => filesUnder(root), [])) {
      const content = await whileThere(() => smallTextOf(file), '');

      if (content.includes(params.text)) {
        holding.push(file);
      }
    }
  }

  return holding;
}

/** The text of a file, or none for one too big to be the payload. */
async function smallTextOf(file: string): Promise<string> {
  const info = await stat(file);

  return info.size < 200_000 ? readFile(file, 'utf8') : '';
}

/** The result of `run`, or `gone` when what it looked at was removed meanwhile (the browser cleans up as it goes). */
async function whileThere<T>(run: () => Promise<T>, gone: T): Promise<T> {
  try {
    return await run();
  } catch (caughtError) {
    if ((caughtError as NodeJS.ErrnoException).code === 'ENOENT') {
      return gone;
    }

    throw caughtError;
  }
}

/**
 * Looks for files holding `text` again and again until stopped, and gives back every one it ever
 * saw: a download that is written and cancelled a moment later is still one that was written.
 */
function watchForFiles(params: { text: string; profileDir: string }) {
  const seen = new Set<string>();
  let running = true;
  const loop = (async () => {
    while (running) {
      for (const file of await filesHolding(params)) {
        seen.add(file);
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  })();

  return {
    stop: async () => {
      running = false;
      await loop;

      return [...seen];
    },
  };
}

const titleOf = async (page: DriverPage) => (await page.location()).title;

/** A page whose body is built when it is asked for, so it may name servers that start later. */
function html(body: string | (() => string)) {
  return (
    _request: unknown,
    response: { setHeader: (n: string, v: string) => void; end: (b: string) => void },
  ) => {
    response.setHeader('content-type', 'text/html');
    response.end(
      `<html><head><title>start</title></head><body>${typeof body === 'function' ? body() : body}</body></html>`,
    );
  };
}

describe.skipIf(!executable)(`a hostile page in a real browser (${reason})`, () => {
  let decoy: PageServer;
  const world = useRealBrowser({
    executable: executable!,
    limits: { actionTimeoutMs: 4000, requestTimeoutMs: 1500 },
    routes: (live) => ({
      '/popups': html(
        "<script>for (let i = 0; i < 1000; i += 1) window.open('about:blank'); document.title = 'popped';</script>",
      ),
      '/dialogs': html(
        "<script>for (let i = 0; i < 50; i += 1) { alert('a'); confirm('b'); prompt('c'); } document.title = 'done';</script>",
      ),
      '/payload.bin': (_request, response) => {
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="payload.bin"',
        });
        response.end('payload bytes');
      },
      '/permissions': html(`<script>
        const ask = (run) => new Promise((resolve) => run(resolve));
        Promise.all([
          ask((done) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(() => done('granted'), (e) => done('denied:' + e.code)) : done('none')),
          Notification.requestPermission().then((state) => state),
          navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', (e) => 'denied:' + e.name) : 'none',
        ]).then((answers) => { document.title = 'asked ' + answers.join(' '); });
      </script>`),
      '/preconnect': html(
        () => `<link rel="preconnect" href="http://127.0.0.1:${decoy.port}"><link rel="dns-prefetch" href="http://127.0.0.1:${decoy.port}">
         <img src="http://127.0.0.1:${decoy.port}/pixel.png"><script>document.title = 'loaded';</script>`,
      ),
      '/socket-page': html(
        () =>
          `<script>const socket = new WebSocket('ws://127.0.0.1:${live.server.port}/socket'); socket.onclose = () => { document.title = 'socket closed'; };</script>`,
      ),
      '/file-location': html(
        "<script>document.title = 'before'; location.href = 'file:///etc/passwd';</script>",
      ),
      '/endless': (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html' });

        const timer = setInterval(() => response.write('x'.repeat(10_000)), 1);

        response.on('close', () => clearInterval(timer));
      },
      '/huge': (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html', 'content-length': '2147483648' });
        response.flushHeaders();
      },
      '/silent': () => undefined,
    }),
  });

  beforeAll(async () => {
    decoy = await startPageServer();
  });

  afterAll(async () => {
    await decoy.close();
  });

  const visit = (target: string) =>
    world.page.goto({ url: world.server.url(target), signal: never });

  it('opens a thousand popups: the call ends in time, every popup is closed and the page still works', async () => {
    const started = performance.now();

    // The flood may hold the page past the time limit; either way the call is bounded.
    await visit('/popups').catch((caughtError: unknown) => caughtError);
    expect(performance.now() - started).toBeLessThan(9000);
    await eventually(async () => world.browser.pageCount() === 1, 15_000);

    expect(world.browser.pageCount()).toBe(1);
    expect((await visit('/hello')).title).toBe('Page');
  });

  it('loops alert, confirm and prompt and is not held up: every dialog is dismissed', async () => {
    await visit('/dialogs');
    await eventually(async () => (await titleOf(world.page)) === 'done');
  });

  it('starts a download that is refused: the host is told, the page still works, and no file holds it anywhere', async () => {
    const refused = () =>
      world.problems.filter((each) => each instanceof DownloadRefusedError).length;
    const before = refused();
    // The profile, and every folder of the temp folder that the browser or its driver may keep a
    // download in, watched the whole time: a file written and cancelled a moment later still counts.
    const watching = watchForFiles({ text: 'payload bytes', profileDir: world.profileDir });

    await expect(visit('/payload.bin')).rejects.toMatchObject({ code: 'navigation-failed' });
    await eventually(async () => refused() > before);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(await watching.stop()).toEqual([]);
    expect(refused() - before).toBe(1);
    expect((await visit('/hello')).title).toBe('Page');
  });

  it('asks for the location, notifications and the camera and is denied or offered nothing', async () => {
    await visit('/permissions');
    await eventually(async () => (await titleOf(world.page)).startsWith('asked'));

    const title = await titleOf(world.page);

    expect(title).not.toContain('granted');
    expect(title).toContain('denied');
  });

  it.skipIf(process.platform !== 'linux')(
    'is started with no way to reach the network itself: no name resolves, a closed proxy, no prompts',
    async () => {
      // The browser rewrites its own title, so its arguments may come back separated by spaces.
      const raw = await readFile(`/proc/${world.browser.processId}/cmdline`, 'utf8');
      const command = raw.replaceAll('\u0000', ' ');

      expect(command).toContain('--deny-permission-prompts');
      expect(command).toContain('--proxy-server=http://127.0.0.1:1');
      expect(command).toContain('--proxy-bypass-list=<-loopback>');
      expect(command).toContain('--host-resolver-rules=MAP * ~NOTFOUND');
      expect(command).toContain(`--user-data-dir=${world.profileDir}`);
    },
  );

  it('preconnects, prefetches and loads an image from an address of its own and nothing connects', async () => {
    await visit('/preconnect');
    await eventually(async () => (await titleOf(world.page)) === 'loaded');
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(decoy.connections()).toBe(0);
    expect(decoy.hits).toEqual([]);
  });

  it('opens a WebSocket to a public-looking host and no connection is made', async () => {
    await visit('/socket-page');
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(world.server.upgrades).toEqual([]);
  });

  it('sends itself to a file address by script and stays on the web page', async () => {
    await visit('/file-location');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect((await world.page.location()).url).toBe(world.server.url('/file-location'));
  });

  it.each(['/endless', '/huge'])(
    'answers %s with more than the limit and the call fails, promptly',
    async (target) => {
      const started = performance.now();

      await expect(visit(target)).rejects.toMatchObject({ code: 'navigation-failed' });
      expect(performance.now() - started).toBeLessThan(6000);
      expect((await visit('/hello')).title).toBe('Page');
    },
  );

  it('visits a server that never answers and the call ends in time, the page still usable', async () => {
    const started = performance.now();

    await expect(visit('/silent')).rejects.toBeInstanceOf(Error);
    expect(performance.now() - started).toBeLessThan(8000);
    expect((await visit('/hello')).title).toBe('Page');
  });
});
