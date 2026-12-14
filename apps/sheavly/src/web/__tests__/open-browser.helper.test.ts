import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebError } from '../../errors/cli.errors.js';
import { createBrowserOpener } from '../open-browser.helper.js';
import { OPENER_GRACE_MS } from '../web.constants.js';
import type { OpenerChild } from '../web.types.js';

const CODE = 'A'.repeat(43);
const URL_WITH_CODE = `http://127.0.0.1:4310/#code=${CODE}`;

type Spawned = {
  program: string;
  args: readonly string[];
  options: { shell: boolean; env: NodeJS.ProcessEnv } & Record<string, unknown>;
};

/** A spawn that records its calls and hands out children the test ends as it likes. */
function fakeSpawn() {
  const calls: Spawned[] = [];
  const children: (EventEmitter & { unref: () => void; unreffed: boolean })[] = [];
  const spawn = (program: string, args: readonly string[], options: Spawned['options']) => {
    const child = Object.assign(new EventEmitter(), {
      unreffed: false,
      unref() {
        child.unreffed = true;
      },
    });

    calls.push({ program, args, options });
    children.push(child);

    return child as OpenerChild;
  };

  return { spawn, calls, children };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createBrowserOpener', () => {
  it('starts the opener with an argument list and no shell: the link is one argument', async () => {
    const { spawn, calls, children } = fakeSpawn();
    const open = createBrowserOpener({ platform: 'linux', spawn, env: { DISPLAY: ':0' } });
    const opened = open({ url: URL_WITH_CODE });

    children[0]?.emit('exit', 0);
    await opened;

    expect(calls).toHaveLength(1);
    expect(calls[0]?.program).toBe('xdg-open');
    expect(calls[0]?.args).toEqual([URL_WITH_CODE]);
    expect(calls[0]?.options.shell).toBe(false);
    expect(calls[0]?.options).toMatchObject({
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    expect(children[0]?.unreffed).toBe(true);
  });

  it('picks the opener of each platform, and the freedesktop one for an unknown platform', async () => {
    const programs: Record<string, { program: string; args: string[] }> = {
      darwin: { program: 'open', args: [URL_WITH_CODE] },
      win32: { program: 'rundll32', args: ['url.dll,FileProtocolHandler', URL_WITH_CODE] },
      freebsd: { program: 'xdg-open', args: [URL_WITH_CODE] },
      constructor: { program: 'xdg-open', args: [URL_WITH_CODE] },
    };

    for (const [platform, { program, args }] of Object.entries(programs)) {
      const { spawn, calls, children } = fakeSpawn();
      const opened = createBrowserOpener({
        platform: platform as NodeJS.Platform,
        spawn,
        env: {},
      })({ url: URL_WITH_CODE });

      children[0]?.emit('exit', 0);
      await opened;

      expect([calls[0]?.program, calls[0]?.args], platform).toEqual([program, args]);
    }
  });

  it("refuses a link that is not the gateway's own before any program starts", async () => {
    const refused = [
      `-x http://127.0.0.1:4310/#code=${CODE}`,
      `--version`,
      `file:///etc/passwd`,
      `http://evil.test:4310/#code=${CODE}`,
      `http://127.0.0.1.evil.test:4310/#code=${CODE}`,
      `http://localhost:4310/#code=${CODE}`,
      `http://127.0.0.1:4310/#code=${CODE} extra`,
      `http://127.0.0.1:4310/#code=${CODE};id`,
      `http://127.0.0.1:4310/#code=${CODE}&x=1`,
      `http://127.0.0.1:4310/#code=${CODE}\n`,
      `http://127.0.0.1:4310/x#code=${CODE}`,
      `http://127.0.0.1:4310/#code=short`,
      `https://127.0.0.1:4310/#code=${CODE}`,
      `http://127.0.0.1:/#code=${CODE}`,
      `http://127.0.0.1:123456/#code=${CODE}`,
      `http://127.0.0.1:4310/`,
      '',
      // The code is exactly 43 characters of its alphabet, and the scheme, host and key are exact.
      `http://127.0.0.1:4310/#code=${CODE}A`,
      `http://127.0.0.1:4310/#code=${CODE.slice(1)}`,
      `http://127.0.0.1:4310/#code=${CODE.slice(1)}+`,
      `HTTP://127.0.0.1:4310/#code=${CODE}`,
      `Http://127.0.0.1:4310/#code=${CODE}`,
      `http://[::1]:4310/#code=${CODE}`,
      `http://0.0.0.0:4310/#code=${CODE}`,
      `http://127.0.0.1:4310/#CODE=${CODE}`,
      `http://127.0.0.1:4310#code=${CODE}`,
    ];

    for (const url of refused) {
      const { spawn, calls } = fakeSpawn();
      const open = createBrowserOpener({ platform: 'linux', spawn, env: {} });

      await expect(open({ url }), JSON.stringify(url)).rejects.toBeInstanceOf(WebError);
      expect(calls, JSON.stringify(url)).toEqual([]);
    }
  });

  it('accepts a code of the whole alphabet, upper and lower case, digits, dash and underscore', async () => {
    const codes = [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq',
      '0123456789_-ABCDEFGHIJKLMNOPQRSTUVWXYZabcde',
      `${'Z'.repeat(21)}-${'_'.repeat(21)}`,
    ];

    for (const code of codes) {
      const { spawn, calls, children } = fakeSpawn();
      const url = `http://127.0.0.1:65535/#code=${code}`;
      const opened = createBrowserOpener({ platform: 'linux', spawn, env: {} })({ url });

      expect(code, code).toHaveLength(43);
      children[0]?.emit('exit', 0);
      await opened;
      expect(calls[0]?.args, code).toEqual([url]);
    }
  });

  it('keeps the token variables out of the opener environment and passes the rest', async () => {
    const { spawn, calls, children } = fakeSpawn();
    const open = createBrowserOpener({
      platform: 'linux',
      spawn,
      env: {
        DISPLAY: ':0',
        PATH: '/usr/bin',
        SERVER_TOKEN: 'a-server-token',
        BACKEND_TOKEN: 'a-backend-token',
      },
    });
    const opened = open({ url: URL_WITH_CODE });

    children[0]?.emit('exit', 0);
    await opened;

    expect(calls[0]?.options.env).toEqual({ DISPLAY: ':0', PATH: '/usr/bin' });
  });

  it('fails with a fixed error that holds neither the link nor the code when the opener is missing', async () => {
    const { spawn, children } = fakeSpawn();
    const open = createBrowserOpener({ platform: 'linux', spawn, env: {} });
    const opened = open({ url: URL_WITH_CODE });
    const failure = opened.catch((caughtError: unknown) => caughtError);

    children[0]?.emit('error', new Error(`spawn xdg-open ENOENT ${URL_WITH_CODE}`));

    const error = await failure;

    expect(error).toBeInstanceOf(WebError);
    expect((error as WebError).message).toContain('sheavly web --no-open');
    expect((error as WebError).message).not.toContain(CODE);
  });

  it('fails when the opener exits with a failure, and when spawn itself throws', async () => {
    const failing = fakeSpawn();
    const opened = createBrowserOpener({ platform: 'linux', spawn: failing.spawn, env: {} })({
      url: URL_WITH_CODE,
    });
    const failure = opened.catch((caughtError: unknown) => caughtError);

    failing.children[0]?.emit('exit', 3);

    expect(await failure).toBeInstanceOf(WebError);

    const throwing = createBrowserOpener({
      platform: 'linux',
      spawn: () => {
        throw new TypeError(`bad argument ${URL_WITH_CODE}`);
      },
      env: {},
    });
    const error = await throwing({ url: URL_WITH_CODE }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(error).toBeInstanceOf(WebError);
    expect((error as WebError).message).not.toContain(CODE);
  });

  it('counts an opener that is still running after its grace time as started', async () => {
    const { spawn } = fakeSpawn();
    const open = createBrowserOpener({ platform: 'linux', spawn, env: {} });
    const opened = open({ url: URL_WITH_CODE });

    await vi.advanceTimersByTimeAsync(OPENER_GRACE_MS);

    await expect(opened).resolves.toBeUndefined();
  });
});
