import { describe, expect, it, vi } from 'vitest';
import { parseDevServerUrl } from '@sheavly/web-ui/dev-server/dev-server-target.utils';
import type { Gateway } from '@sheavly/web-ui/gateway/gateway.types';
import type { VerifiedServer } from '../../chat/chat.types.js';
import { NoServerError, WebError } from '../../errors/cli.errors.js';
import { createWebCommand } from '../web.helper.js';
import type { OpenBrowser, ProbeDevServer, StartGateway } from '../web.types.js';

const ORIGIN = 'http://127.0.0.1:4310';
const LINK = `${ORIGIN}/#code=${'A'.repeat(43)}`;
const SERVER: VerifiedServer = {
  url: 'http://127.0.0.1:4000',
  token: 'a-token-that-must-never-be-printed',
  protocolVersion: '1.0.0',
  serverVersion: '0.4.0',
};
/** The bound a test gives each step that never settles: far longer than any test waits. */
const NEVER = new Promise<never>(() => undefined);
/** How long the command may take to end once a stop has come; a step's own timeout is 5 seconds. */
const PROMPTLY_MS = 1000;

/** Whether `done` settles within `ms`: a command that waits for a step makes this false, not hang. */
async function endsWithin(done: Promise<void>, ms: number): Promise<boolean> {
  const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms));

  return Promise.race([done.then(() => true), late]);
}

/** The command on fakes: nothing here listens, spawns or waits for real, and each step is a seam. */
function setUp(
  options: {
    lookup?: () => Promise<VerifiedServer>;
    probe?: ProbeDevServer;
    /** What starting the gateway does, given the fake one it would give: a test holds it back. */
    startGateway?: (gateway: Gateway) => Promise<Gateway>;
    opener?: OpenBrowser;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(() => Promise.resolve());
  const gateway: Gateway = {
    origin: ORIGIN,
    bound: { address: '127.0.0.1', family: 'IPv4', port: 4310 },
    issueLaunchUrl: () => LINK,
    close,
  };
  const findServer = vi.fn(options.lookup ?? (() => Promise.resolve(SERVER)));
  const startGateway = vi.fn<StartGateway>(() =>
    options.startGateway ? options.startGateway(gateway) : Promise.resolve(gateway),
  );
  const openBrowser = vi.fn<OpenBrowser>(options.opener ?? (() => Promise.resolve()));
  const probe = vi.fn<ProbeDevServer>(options.probe ?? (() => Promise.resolve()));
  const exit = vi.fn<(code: number) => void>();
  const release = vi.fn();
  const signal = Promise.withResolvers<undefined>();
  const arrival = { requested: false };
  const command = createWebCommand({
    findServer,
    startGateway,
    openBrowser,
    parseDevServer: parseDevServerUrl,
    probeDevServer: probe,
    clientDir: () => '/built/page',
    watchStop: () => ({
      stopped: signal.promise,
      requested: () => arrival.requested,
      release,
    }),
    exit,
    streams: { out: (text) => out.push(text), err: (text) => err.push(text) },
  });

  return {
    command,
    close,
    findServer,
    startGateway,
    openBrowser,
    probe,
    exit,
    release,
    printed: () => out.join(''),
    errors: () => err.join(''),
    stop: () => {
      arrival.requested = true;
      signal.resolve(undefined);
    },
    run: (args: readonly string[] = ['--no-open']) => command.run({ args, env: {} }),
  };
}

/** Lets what a stop has queued run: promise reactions and a turn of the event loop. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The arguments that make the command check a dev server (one that is not asked) first. */
const DEV_SERVER_ARGS = ['--no-open', '--dev-server', 'http://127.0.0.1:5173'];

/** What every stop during start-up must come to: the command ended promptly, exit 0, no error. */
async function expectEndedAtOnce(params: {
  setup: ReturnType<typeof setUp>;
  done: Promise<void>;
}): Promise<void> {
  const { setup, done } = params;

  expect(await endsWithin(done, PROMPTLY_MS)).toBe(true);
  expect(setup.exit).toHaveBeenCalledExactlyOnceWith(0);
  expect(setup.errors()).toBe('');
}

describe('a stop (SIGINT, SIGTERM or SIGHUP) while the command starts up', () => {
  it('ends at once during the lookup, which takes no signal: exit 0, nothing printed, no gateway', async () => {
    const setup = setUp({ lookup: () => NEVER });
    const done = setup.run();

    await vi.waitFor(() => expect(setup.findServer).toHaveBeenCalledOnce());
    setup.stop();
    await expectEndedAtOnce({ setup, done });

    expect(setup.printed()).toBe('');
    expect(setup.startGateway).not.toHaveBeenCalled();
    expect(setup.openBrowser).not.toHaveBeenCalled();
    expect(setup.release).toHaveBeenCalledOnce();
  }, 5000);

  it('says nothing of what the abandoned lookup then fails with, a path included', async () => {
    let fail: (error: Error) => void = () => undefined;
    const setup = setUp({
      lookup: () =>
        new Promise<VerifiedServer>((_resolve, reject) => {
          fail = reject;
        }),
    });
    const done = setup.run();

    await vi.waitFor(() => expect(setup.findServer).toHaveBeenCalledOnce());
    setup.stop();
    await done;
    fail(new NoServerError('No discovery file in /home/someone/.sheavly/runtime'));
    await settle();

    expect(setup.printed()).toBe('');
    expect(setup.errors()).toBe('');
    expect(setup.startGateway).not.toHaveBeenCalled();
  }, 5000);

  it('ends at once during the dev server probe, which is told to give up through its signal', async () => {
    const setup = setUp({
      probe: ({ signal }) =>
        new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new WebError('The dev server did not answer.')),
          );
        }),
    });
    const done = setup.run(DEV_SERVER_ARGS);

    await vi.waitFor(() => expect(setup.probe).toHaveBeenCalledOnce());
    setup.stop();
    await expectEndedAtOnce({ setup, done });

    expect(setup.probe.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    expect(setup.printed()).toBe('');
    expect(setup.findServer).not.toHaveBeenCalled();
  }, 5000);

  it('ends at once during a probe that ignores its signal as well: it is not waited for', async () => {
    const setup = setUp({ probe: () => NEVER });
    const done = setup.run(DEV_SERVER_ARGS);

    await vi.waitFor(() => expect(setup.probe).toHaveBeenCalledOnce());
    setup.stop();
    await expectEndedAtOnce({ setup, done });
  }, 5000);

  it('closes the gateway that came up as the stop arrived, and prints and opens nothing', async () => {
    let up: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      up = resolve;
    });
    const setup = setUp({
      startGateway: async (gateway) => {
        await held;

        return gateway;
      },
    });
    const done = setup.run(['--no-open']);

    await vi.waitFor(() => expect(setup.startGateway).toHaveBeenCalledOnce());
    setup.stop();
    up();
    await expectEndedAtOnce({ setup, done });

    expect(setup.close).toHaveBeenCalledOnce();
    expect(setup.printed()).toBe('');
    expect(setup.openBrowser).not.toHaveBeenCalled();
  }, 5000);

  it('says nothing of a gateway start that fails as the stop arrives: exit 0, no error text', async () => {
    let fail: (error: Error) => void = () => undefined;
    const setup = setUp({
      startGateway: () =>
        new Promise<Gateway>((_resolve, reject) => {
          fail = reject;
        }),
    });
    const done = setup.run();

    await vi.waitFor(() => expect(setup.startGateway).toHaveBeenCalledOnce());
    setup.stop();
    fail(
      new WebError('The web UI page is not built: run `npm run build -w @sheavly/web-ui` first.'),
    );

    // A command that reports the failure rejects here, which fails this line and not by a hang.
    await expect(done).resolves.toBeUndefined();
    expect(setup.exit).toHaveBeenCalledExactlyOnceWith(0);
    expect(setup.printed()).toBe('');
    expect(setup.errors()).toBe('');
  }, 5000);

  it('does not wait for the opener grace: the gateway is closed and exit 0 at once', async () => {
    const setup = setUp({ opener: () => NEVER });
    const done = setup.run([]);

    await vi.waitFor(() => expect(setup.openBrowser).toHaveBeenCalledOnce());
    setup.stop();
    await expectEndedAtOnce({ setup, done });

    expect(setup.close).toHaveBeenCalledOnce();
    // The address was printed before the opener started; nothing says it is running, and no error.
    expect(setup.printed()).toBe(`Sheavly web UI: ${ORIGIN}/\n`);
  }, 5000);
});

describe('a stop once the command is waiting, and a failure with no stop', () => {
  it('closes the gateway and ends without the exit seam: nothing was left behind', async () => {
    const setup = setUp();
    const done = setup.run();

    await vi.waitFor(() => expect(setup.printed()).toContain('Ctrl+C'));
    setup.stop();
    await done;

    expect(setup.close).toHaveBeenCalledOnce();
    expect(setup.exit).not.toHaveBeenCalled();
  }, 5000);

  it('still reports a lookup that fails when no stop came, and does not end the process itself', async () => {
    const setup = setUp({
      lookup: () => Promise.reject(new NoServerError('No server is running.')),
    });

    await expect(setup.run()).rejects.toThrow('No server is running.');

    expect(setup.exit).not.toHaveBeenCalled();
    expect(setup.startGateway).not.toHaveBeenCalled();
  }, 5000);

  it('still reports a dev server that does not answer when no stop came', async () => {
    const setup = setUp({
      probe: () => Promise.reject(new WebError('The dev server did not answer.')),
    });

    await expect(setup.run(DEV_SERVER_ARGS)).rejects.toThrow('The dev server did not answer.');

    expect(setup.exit).not.toHaveBeenCalled();
    expect(setup.findServer).not.toHaveBeenCalled();
  }, 5000);
});
