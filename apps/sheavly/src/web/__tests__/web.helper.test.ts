import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRecordingServers } from '@sheavly/backend/testing/recording-server.fake';
import { parseDevServerUrl } from '@sheavly/web-ui/dev-server/dev-server-target.utils';
import { startGateway } from '@sheavly/web-ui/gateway/start-gateway.helper';
import type { VerifiedServer } from '../../chat/chat.types.js';
import { NoServerError, UsageError, WebError } from '../../errors/cli.errors.js';
import { createWebCommand } from '../web.helper.js';
import type { OpenBrowser, ProbeDevServer, StartGateway } from '../web.types.js';

const TOKEN = `TOKEN-${randomBytes(32).toString('base64url')}`;
const LAUNCH_URL = /^(http:\/\/127\.0\.0\.1:\d+)\/#code=([A-Za-z0-9_-]{43})$/;
const folders: string[] = [];
const gateways: { close: () => Promise<void> }[] = [];
const listeners = useRecordingServers();

afterEach(async () => {
  // A test that ends the command closes its gateway itself; closing again is harmless.
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** A folder with the one file a built page needs to be accepted: the gateway serves it as is. */
async function pageFolder(built = true): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'sheavly-web-page-'));
  const folder = path.join(root, 'client');

  folders.push(root);
  await mkdir(folder);

  if (built) await writeFile(path.join(folder, 'index.html'), '<!doctype html><title>page</title>');

  return folder;
}

/** The command with the real gateway, a lookup that finds a backend, and a recording opener. */
async function setUp(
  options: {
    opener?: OpenBrowser;
    built?: boolean;
    startGateway?: StartGateway;
    probe?: ProbeDevServer;
  } = {},
) {
  const backend = await listeners.start(() => ({ status: 200, body: '[]' }));
  const folder = await pageFolder(options.built);
  const server: VerifiedServer = {
    url: backend.url,
    token: TOKEN,
    protocolVersion: '1.0.0',
    serverVersion: '0.4.0',
  };
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  const findServer = vi.fn(() => Promise.resolve(server));
  const exit = vi.fn<(code: number) => void>();
  const probe = vi.fn<ProbeDevServer>(options.probe ?? (() => Promise.resolve()));
  const release = vi.fn();
  const signal = Promise.withResolvers<undefined>();
  const stopped = signal.promise;
  const arrival = { requested: false };
  const stop = () => {
    arrival.requested = true;
    signal.resolve(undefined);
  };
  const openBrowser: OpenBrowser =
    options.opener ??
    ((params) => {
      opened.push(params.url);

      return Promise.resolve();
    });
  const command = createWebCommand({
    findServer,
    startGateway:
      options.startGateway ??
      (async (gatewayOptions) => {
        const gateway = await startGateway(gatewayOptions);

        gateways.push(gateway);

        return gateway;
      }),
    openBrowser,
    parseDevServer: parseDevServerUrl,
    probeDevServer: probe,
    clientDir: () => folder,
    watchStop: () => ({ stopped, requested: () => arrival.requested, release }),
    exit,
    streams: { out: (text) => out.push(text), err: (text) => err.push(text) },
  });

  return {
    backend,
    command,
    findServer,
    probe,
    exit,
    release,
    opened,
    stop,
    printed: () => out.join(''),
    errors: () => err.join(''),
    /** Runs the command and waits until it says how to stop it: the gateway is then up. */
    start: async (args: readonly string[] = [], env: NodeJS.ProcessEnv = {}) => {
      const done = command.run({ args, env });

      await vi.waitFor(() => expect(out.join('')).toContain('Ctrl+C'));

      return { done, origin: /Sheavly web UI: (\S+?)\/\n/.exec(out.join(''))?.[1] ?? '' };
    },
  };
}

/** Trades a launch code for a session the way the page does, with the headers a browser sends. */
function exchange(params: { origin: string; code: string }): Promise<Response> {
  return fetch(`${params.origin}/session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: params.origin,
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify({ code: params.code }),
  });
}

describe('sheavly web, on the real gateway', () => {
  it('finds the server, opens the browser once with the launch link and says how to stop', async () => {
    const setup = await setUp();
    const { done, origin } = await setup.start();

    expect(setup.findServer).toHaveBeenCalledOnce();
    expect(setup.opened).toHaveLength(1);
    expect(LAUNCH_URL.exec(setup.opened[0] ?? '')?.[1]).toBe(origin);
    expect(setup.printed()).toBe(`Sheavly web UI: ${origin}/\nPress Ctrl+C to stop.\n`);
    expect(setup.errors()).toBe('');

    setup.stop();
    await done;
  });

  it('prints neither the code nor the token, and the opener gets only the link', async () => {
    const setup = await setUp();
    const { done } = await setup.start();
    const code = LAUNCH_URL.exec(setup.opened[0] ?? '')?.[2] ?? '';

    expect(code).toHaveLength(43);

    const exchanged = await exchange({
      origin: LAUNCH_URL.exec(setup.opened[0] ?? '')?.[1] ?? '',
      code,
    });

    expect(exchanged.status).toBe(204);

    setup.stop();
    await done;

    const everything = `${setup.printed()}${setup.errors()}`;

    expect(everything).not.toContain(code);
    expect(everything).not.toContain(TOKEN);
    expect(setup.opened.join('')).not.toContain(TOKEN);
  });

  it('gives the backend the token only through the gateway, after the code is traded for a session', async () => {
    const setup = await setUp();
    const { done, origin } = await setup.start();
    const code = LAUNCH_URL.exec(setup.opened[0] ?? '')?.[2] ?? '';
    const session = (await exchange({ origin, code })).headers.get('set-cookie') ?? '';
    const cookie = session.split(';')[0] ?? '';
    const answered = await fetch(`${origin}/api/conversations`, {
      headers: { cookie, 'sec-fetch-site': 'same-origin' },
    });
    const text = await answered.text();

    expect(answered.status).toBe(200);
    expect(`${session}${text}${[...answered.headers].join()}`).not.toContain(TOKEN);
    expect(setup.backend.requests().map((request) => request.headers.authorization)).toEqual([
      `Bearer ${TOKEN}`,
    ]);

    setup.stop();
    await done;
  });

  it('lets the launch code work once: a second use of the same link is refused', async () => {
    const setup = await setUp();
    const { done, origin } = await setup.start();
    const code = LAUNCH_URL.exec(setup.opened[0] ?? '')?.[2] ?? '';

    expect((await exchange({ origin, code })).status).toBe(204);
    expect((await exchange({ origin, code })).status).toBe(403);

    setup.stop();
    await done;
  });

  it('closes the gateway when it is stopped: the command ends and the port stops answering', async () => {
    const setup = await setUp();
    const { done, origin } = await setup.start();

    setup.stop();
    await done;

    expect(setup.release).toHaveBeenCalledOnce();
    expect(setup.exit).not.toHaveBeenCalled();
    await expect(fetch(`${origin}/`)).rejects.toThrow();
  });

  it('prints the link with its code and opens nothing under --no-open', async () => {
    const setup = await setUp();
    const { done, origin } = await setup.start(['--no-open']);
    const link = /(http:\/\/127\.0\.0\.1:\d+\/#code=\S+)\n/.exec(setup.printed())?.[1] ?? '';
    const code = LAUNCH_URL.exec(link)?.[2] ?? '';

    expect(setup.opened).toEqual([]);
    expect(LAUNCH_URL.exec(link)?.[1]).toBe(origin);
    expect(setup.printed()).toContain('expires after two minutes');
    expect(setup.printed()).not.toContain(TOKEN);
    expect((await exchange({ origin, code })).status).toBe(204);

    setup.stop();
    await done;
  });

  it('closes the gateway and says how to continue when the browser cannot be opened', async () => {
    const failing: OpenBrowser = () =>
      Promise.reject(new WebError('The browser could not be opened.'));
    const setup = await setUp({ opener: failing });
    const done = setup.command.run({ args: [], env: {} });

    await expect(done).rejects.toBeInstanceOf(WebError);

    const origin = /Sheavly web UI: (\S+?)\/\n/.exec(setup.printed())?.[1] ?? '';

    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(setup.printed()).not.toMatch(/#code=/);
    expect(setup.release).toHaveBeenCalledOnce();
    await expect(fetch(`${origin}/`)).rejects.toThrow();
  });

  it('notes that BACKEND_URL is ignored and still uses the verified server', async () => {
    const setup = await setUp();
    const env = { BACKEND_URL: 'http://127.0.0.1:9', BACKEND_TOKEN: 'a-token-in-the-environment' };
    const { done } = await setup.start([], env);

    expect(setup.errors()).toContain('BACKEND_URL is ignored');
    expect(setup.errors()).not.toContain('a-token-in-the-environment');
    expect(setup.findServer).toHaveBeenCalledWith(env);

    setup.stop();
    await done;
  });

  it("starts no gateway when no server is found, and passes the lookup's own words on", async () => {
    const start = vi.fn<StartGateway>();
    const setup = await setUp({ startGateway: start });

    setup.findServer.mockRejectedValueOnce(new NoServerError('No server is running.'));

    await expect(setup.command.run({ args: [], env: {} })).rejects.toThrow('No server is running.');
    expect(start).not.toHaveBeenCalled();
  });

  it('refuses unknown arguments before it looks for a server', async () => {
    const setup = await setUp();

    await expect(setup.command.run({ args: ['--port', '1'], env: {} })).rejects.toBeInstanceOf(
      UsageError,
    );
    expect(setup.findServer).not.toHaveBeenCalled();
  });

  it('says how to build the page when it is not built, and opens nothing', async () => {
    const setup = await setUp({ built: false });

    await expect(setup.command.run({ args: [], env: {} })).rejects.toThrow(
      'npm run build -w @sheavly/web-ui',
    );
    expect(setup.opened).toEqual([]);
  });

  it('reports what a request threw by its name only, never its message', async () => {
    let report: (error: unknown) => void = () => undefined;
    const setup = await setUp({
      startGateway: async (options) => {
        report = options.onUnexpectedError;

        const gateway = await startGateway(options);

        gateways.push(gateway);

        return gateway;
      },
    });
    const { done } = await setup.start();

    report(new TypeError(`broke on /home/someone/${TOKEN}`));
    report('not an error object');

    expect(setup.errors()).toBe(
      'sheavly web: a request failed unexpectedly (TypeError)\nsheavly web: a request failed unexpectedly (Error)\n',
    );

    setup.stop();
    await done;
  });

  it('refuses a dev server that is not on this machine before it looks for anything', async () => {
    const setup = await setUp();

    for (const url of ['http://example.com:5173', 'http://127.0.0.1', 'https://127.0.0.1:5173']) {
      await expect(
        setup.command.run({ args: ['--dev-server', url], env: {} }),
        url,
      ).rejects.toThrow('dev server');
    }

    expect(setup.probe).not.toHaveBeenCalled();
    expect(setup.findServer).not.toHaveBeenCalled();
    expect(gateways).toHaveLength(0);
  });

  it('asks the dev server first, then looks for the server, and starts nothing when it does not answer', async () => {
    const setup = await setUp({
      probe: () => Promise.reject(new WebError('The dev server did not answer.')),
    });

    await expect(
      setup.command.run({ args: ['--dev-server', 'http://127.0.0.1:5173'], env: {} }),
    ).rejects.toThrow('The dev server did not answer.');

    expect(setup.probe).toHaveBeenCalledWith({
      hostHeader: '127.0.0.1:5173',
      signal: expect.any(AbortSignal) as AbortSignal,
    });
    expect(setup.findServer).not.toHaveBeenCalled();
    expect(gateways).toHaveLength(0);
    expect(setup.printed()).toBe('');
    expect(setup.opened).toEqual([]);
  });

  it('probes a dev server that is fine once, before the lookup, and then goes on', async () => {
    const dev = await listeners.start(() => ({ status: 200, body: '<title>dev</title>' }));
    const setup = await setUp({ built: false });
    const { done } = await setup.start(['--dev-server', dev.url]);

    expect(setup.probe).toHaveBeenCalledOnce();
    expect(setup.probe.mock.calls[0]?.[0].hostHeader).toBe(new URL(dev.url).host);
    expect(setup.probe.mock.invocationCallOrder[0]).toBeLessThan(
      setup.findServer.mock.invocationCallOrder[0] ?? 0,
    );

    setup.stop();
    await done;
  });

  it('serves the page from the dev server under --dev-server, behind the same gateway', async () => {
    const dev = await listeners.start(() => ({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>dev page</title>',
    }));
    const setup = await setUp({ built: false });
    const { done, origin } = await setup.start(['--dev-server', dev.url]);
    const page = await fetch(`${origin}/`);

    expect(await page.text()).toContain('dev page');
    expect(dev.requests().map((request) => request.headers.authorization)).toEqual([undefined]);
    expect(dev.everything()).not.toContain(TOKEN);

    setup.stop();
    await done;
  });
});
