import { describe, expect, it } from 'vitest';
import { DevServerError, GatewayStartError } from '../../errors/gateway.errors.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { makePageFolder } from '../../testing/page-folder.fake.js';
import { useGatewayFixtures } from '../../testing/use-gateway-fixture.fake.js';
import { handshakeHeaders, openHandshake } from '../../testing/ws-handshake.fake.js';
import { startGateway } from '../start-gateway.helper.js';

// Dev mode is chosen by naming a dev server when the gateway starts, and by nothing else. Without
// one the gateway is the production gateway: these tests pin what that means.

const start = useGatewayFixtures();

// The production policy of the UI framework spec, written out in full: a change to it is a change
// to this test.
const PRODUCTION_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'";

describe('a gateway started without a dev server', () => {
  it('serves the built page with exactly the production headers', async () => {
    const { send } = await start();
    const answer = await send({ method: 'GET', target: '/', site: null, origin: null });

    expect(answer.status).toBe(200);
    expect(answer.headers).toMatchObject({
      'content-security-policy': PRODUCTION_POLICY,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store',
      'content-type': 'text/html; charset=utf-8',
    });
  });

  it("has no proxy: Vite's paths are the fixed 404 of any file the build does not hold", async () => {
    const { send } = await start();

    for (const target of ['/@vite/client', '/@react-refresh', '/src/shell/main.ts']) {
      const answer = await send({ method: 'GET', target, site: null, origin: null });

      expect(answer.status).toBe(404);
      expect(answer.body).toBe('{"error":{"code":"not_found"}}');
    }
  });

  it.each([
    ['a header that says dev', ['X-Sheavly-Dev', '1']],
    ['a header that names a dev server', ['X-Dev-Server', 'http://127.0.0.1:5173']],
    ['an Accept that asks for it', ['Accept', 'text/html; dev=1']],
  ])('keeps the production policy when a request carries %s', async (_name, extra) => {
    const { send } = await start();
    const answer = await send({ method: 'GET', target: '/', site: null, origin: null, extra });

    expect(answer.headers['content-security-policy']).toBe(PRODUCTION_POLICY);
  });

  it('keeps the production policy when the query asks for dev', async () => {
    const { send } = await start();
    const answer = await send({
      method: 'GET',
      target: '/?dev=1&devServer=http://127.0.0.1:5173',
      site: null,
      origin: null,
    });

    expect(answer.status).toBe(200);
    expect(answer.headers['content-security-policy']).toBe(PRODUCTION_POLICY);
  });

  it('drops every upgrade, even one that would pass in dev mode, and opens nothing', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();
    const socket = openHandshake({
      port: fixture.port,
      headers: fixture.headers({ site: null, cookie, extra: handshakeHeaders() }),
    });

    expect(await socket.head).toBe('');
    expect(await socket.closed).toBe(true);
    expect(fixture.unexpected).toEqual([]);
  });
});

describe('naming a dev server', () => {
  const options = {
    backendUrl: 'http://127.0.0.1:1',
    token: BACKEND_TOKEN,
    onUnexpectedError: () => undefined,
  };

  it.each([
    ['another host', 'http://evil.test:5173'],
    ['a private address', 'http://192.168.1.10:5173'],
    ['https', 'https://127.0.0.1:5173'],
    ['a URL with no port', 'http://127.0.0.1'],
    ['a URL with a path', 'http://127.0.0.1:5173/x'],
  ])('is refused before anything listens for %s', async (_name, devServer) => {
    await expect(startGateway({ ...options, devServer })).rejects.toBeInstanceOf(DevServerError);
  });

  it('is refused, before anything listens, when there is no page source at all', async () => {
    // What a caller of plain JavaScript can do; the types refuse it.
    const none = { ...options } as unknown as Parameters<typeof startGateway>[0];

    await expect(startGateway(none)).rejects.toBeInstanceOf(GatewayStartError);
    await expect(startGateway(none)).rejects.toThrow(/exactly one page source/);
  });

  it('is refused when both a built page and a dev server are given, and dev does not win', async () => {
    const page = await makePageFolder({ files: { 'index.html': '<!doctype html>' } });
    const both = {
      ...options,
      clientDir: page.clientDir,
      devServer: 'http://127.0.0.1:5173',
    } as unknown as Parameters<typeof startGateway>[0];

    try {
      await expect(startGateway(both)).rejects.toBeInstanceOf(GatewayStartError);
    } finally {
      await page.remove();
    }
  });

  it('names no value in that refusal: not the folder, not the dev server, not the token', async () => {
    const both = {
      ...options,
      clientDir: '/secret/folder',
      devServer: 'http://127.0.0.1:5173',
    } as unknown as Parameters<typeof startGateway>[0];
    const error = await startGateway(both).catch((caughtError: unknown) => caughtError);

    expect((error as Error).message).not.toMatch(/secret|5173|TOKEN/);
  });

  it('ignores a devServer that something else put on Object.prototype, and refuses to start', async () => {
    const none = { ...options } as unknown as Parameters<typeof startGateway>[0];

    (Object.prototype as Record<string, unknown>).devServer = 'http://127.0.0.1:5173';

    try {
      await expect(startGateway(none)).rejects.toBeInstanceOf(GatewayStartError);
    } finally {
      delete (Object.prototype as Record<string, unknown>).devServer;
    }

    expect('devServer' in {}).toBe(false);
  });

  it('ignores a clientDir on Object.prototype too, and does not let it count as the one source', async () => {
    const dev = { ...options, devServer: 'http://127.0.0.1:1' };

    (Object.prototype as Record<string, unknown>).clientDir = '/inherited/folder';

    try {
      const gateway = await startGateway(dev);

      // The own devServer is the one source: dev mode, not an error and not the inherited folder.
      expect((await fetch(`${gateway.origin}/`)).status).toBe(502);
      await gateway.close();
    } finally {
      delete (Object.prototype as Record<string, unknown>).clientDir;
    }

    expect('clientDir' in {}).toBe(false);
  });

  it.each([
    ['a null clientDir', { clientDir: null }],
    ['a numeric clientDir', { clientDir: 5 }],
    ['an object clientDir', { clientDir: { path: '/secret/folder' } }],
    ['a null devServer', { devServer: null }],
    ['a numeric devServer', { devServer: 5 }],
    ['a boolean devServer', { devServer: true }],
    ['an array devServer', { devServer: ['http://127.0.0.1:5173'] }],
    [
      'a null clientDir beside a devServer string',
      { clientDir: null, devServer: 'http://127.0.0.1:5173' },
    ],
  ])('raises the gateway error, naming no value, for %s', async (_name, source) => {
    const bad = { ...options, ...source } as unknown as Parameters<typeof startGateway>[0];
    const error = await startGateway(bad).catch((caughtError: unknown) => caughtError);

    expect(error).toBeInstanceOf(GatewayStartError);
    expect((error as Error).message).not.toMatch(/secret|5173|TOKEN/);
  });

  it('starts for a loopback dev server that is not up yet, and answers its page with a 502', async () => {
    const gateway = await startGateway({ ...options, devServer: 'http://127.0.0.1:1' });

    try {
      const answer = await fetch(`${gateway.origin}/`);

      expect(answer.status).toBe(502);
      expect(await answer.text()).toBe('{"error":{"code":"backend_unavailable"}}');
    } finally {
      await gateway.close();
    }
  });
});
