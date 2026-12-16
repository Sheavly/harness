import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';

const scenarios = useFinderScenarios();
const { cli } = scenarios;
const LINK = /(http:\/\/127\.0\.0\.1:\d+)\/#code=([A-Za-z0-9_-]{43})/;

/** The page-serving dev server the gateway is pointed at: no build is needed to run the command. */
function devPage() {
  return scenarios.listeners.start(() => ({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><title>dev page</title>',
  }));
}

/**
 * A real server, a page-serving dev server and `sheavly web --no-open` on them, up and having
 * printed its link: the server, the command, the gateway's origin and the launch code.
 */
async function webOnDevPage(env: Record<string, string | undefined> = {}) {
  const server = await cli.start({}, ['serve']);
  const dev = await devPage();
  const web = cli.begin(env, ['web', '--no-open', '--dev-server', dev.url]);

  await vi.waitFor(() => expect(web.stdout()).toMatch(LINK), { timeout: 60_000 });

  const [, origin = '', code = ''] = LINK.exec(web.stdout()) ?? [];

  return { server, web, origin, code };
}

/** What `sheavly web` with `args` ended with on its own: its exit code and what it printed. */
async function webEnded(args: readonly string[]) {
  const web = await cli.startAndWaitForExit({}, ['web', ...args]);
  const ended = await web.exited;

  return { code: ended.code, out: web.stdout(), err: web.stderr() };
}

describe.skipIf(process.platform === 'win32')('sheavly web, on a real server', () => {
  it('reaches the real server through the gateway, keeps its token out of everything and stops on SIGINT', async () => {
    // The harness gives every child the token in its environment; a user's shell has none, and
    // the command must find it in the discovery file only.
    const { server, web, origin, code } = await webOnDevPage({ SERVER_TOKEN: undefined });
    const health = (await (await fetch(new URL('/health', server.url))).json()) as {
      serverVersion: string;
    };
    const exchange = () =>
      fetch(`${origin}/session`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ code }),
      });
    const first = await exchange();
    const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const answered = await fetch(`${origin}/api/health`, {
      headers: { cookie, 'sec-fetch-site': 'same-origin' },
    });

    expect(first.status).toBe(204);
    expect(((await answered.json()) as { serverVersion: string }).serverVersion).toBe(
      health.serverVersion,
    );
    expect((await exchange()).status).toBe(403);

    if (process.platform === 'linux') {
      const argv = await readFile(`/proc/${String(web.pid)}/cmdline`, 'utf8');
      const environment = await readFile(`/proc/${String(web.pid)}/environ`, 'utf8');

      expect(argv).not.toContain(cli.folders().token);
      expect(environment).not.toContain(cli.folders().token);
    }

    const ended = await web.stop('SIGINT');

    expect(ended).toEqual({ code: 0, signal: null });
    expect(`${web.stdout().replace(code, '')}${web.stderr()}`).not.toContain(cli.folders().token);
    expect(web.stderr()).toBe('');
    await expect(fetch(`${origin}/`)).rejects.toThrow();
  }, 120_000);

  it('says no server is running, starts no gateway and exits 1 when there is none', async () => {
    const ended = await webEnded(['--no-open']);

    expect(ended.code).toBe(1);
    expect(ended.out).toBe('');
    expect(ended.err).toMatch(/^sheavly: /);
    expect(ended.err).toContain('sheavly serve');
    await scenarios.expectNothingCreated();
  }, 60_000);

  it.each(['SIGTERM', 'SIGHUP'] as const)(
    'stops on %s as on SIGINT: exit 0 and the port closed',
    async (signal) => {
      const { web, origin } = await webOnDevPage();

      expect(await web.stop(signal)).toEqual({ code: 0, signal: null });
      await expect(fetch(`${origin}/`)).rejects.toThrow();
      expect(web.stderr()).toBe('');
    },
    120_000,
  );

  it('refuses a dev server that is not on this machine before it looks for a server, exit 1', async () => {
    // No server runs: were the lookup first, its message would be the one printed.
    const ended = await webEnded(['--dev-server', 'http://example.com:5173']);

    expect(ended.code).toBe(1);
    expect(ended.out).toBe('');
    expect(ended.err).toMatch(/^sheavly: /);
    expect(ended.err).not.toContain('sheavly serve');
    expect(ended.err).not.toContain('example.com');
    await scenarios.expectNothingCreated();
  }, 60_000);

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'ends at once on %s during the dev server probe: exit 0 in under a second, nothing printed',
    async (signal) => {
      // A dev server that accepts the connection and never answers keeps the probe waiting for its
      // own 3 seconds, so a command that waited for it would take longer than the bound below.
      const listener = createServer();
      const connections: unknown[] = [];

      listener.on('connection', (socket) => connections.push(socket));
      await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));

      const { port } = listener.address() as AddressInfo;
      const web = cli.begin({}, ['web', '--no-open', '--dev-server', `http://127.0.0.1:${port}`]);

      try {
        await vi.waitFor(() => expect(connections).toHaveLength(1), { timeout: 60_000 });

        const asked = performance.now();
        const ended = await web.stop(signal);

        expect(ended).toEqual({ code: 0, signal: null });
        expect(performance.now() - asked).toBeLessThan(1000);
        expect(web.stdout()).toBe('');
        expect(web.stderr()).toBe('');
      } finally {
        for (const socket of connections) (socket as Socket).destroy();
        listener.close();
      }
    },
    120_000,
  );

  it('prints no link and starts no gateway when the dev server does not answer, exit 1', async () => {
    await cli.start({}, ['serve']);

    const ended = await webEnded(['--no-open', '--dev-server', 'http://127.0.0.1:1']);

    expect(ended.code).toBe(1);
    expect(ended.out).toBe('');
    expect(ended.err).toContain('The dev server did not answer');
    expect(ended.err).not.toContain(cli.folders().token);
  }, 120_000);
});
