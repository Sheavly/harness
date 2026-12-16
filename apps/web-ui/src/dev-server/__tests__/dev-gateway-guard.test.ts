import { describe, expect, it } from 'vitest';
import { SOCKET_WAIT_MS } from '../../testing/dev-server.constants.js';
import { handshakeHeaders, openHandshake } from '../../testing/ws-handshake.fake.js';
import { useDevGateway } from '../../testing/use-dev-gateway.fake.js';

const gateway = useDevGateway();

// The checks of the production gateway all still hold in dev mode: the page and the hot-update
// socket are two classes of its table, and each defect is refused before the dev server is asked.

describe('the page class in dev mode', () => {
  it.each([
    ['a foreign Host', { host: 'evil.test' }],
    ['a Host that is sent twice', { host: ['127.0.0.1:1', '127.0.0.1:1'] }],
    ['a cross-site fetch', { site: 'cross-site' }],
    ['a same-site fetch from another local port', { site: 'same-site' }],
  ])('refuses %s with the fixed 403 and asks the dev server nothing', async (_name, defect) => {
    const answer = await gateway.fixture().send({
      method: 'GET',
      target: '/@vite/client',
      origin: null,
      site: null,
      ...defect,
    });

    expect(answer.status).toBe(403);
    expect(answer.body).toBe('{"error":{"code":"forbidden"}}');
    expect(gateway.dev().requests).toHaveLength(0);
  });

  it.each([
    ['an absolute-form target', 'http://evil.test/x'],
    ['a protocol-relative target', '//evil.test/x'],
    ['a dot-dot segment', '/src/../../etc/passwd'],
    ['an escaped dot-dot segment', '/src/%2e%2e/secret'],
    ['an escaped slash', '/src/a%2fb'],
    ['a backslash', '/src/a\\b'],
    ['an empty segment', '/src//a'],
  ])('refuses %s before the dev server sees it', async (_name, target) => {
    const answer = await gateway
      .fixture()
      .send({ method: 'GET', target, origin: null, site: null });

    expect(answer.status).toBe(403);
    expect(gateway.dev().requests).toHaveLength(0);
  });

  it.each(['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'TRACE'])(
    'refuses %s on a page path, so the dev server is never written to',
    async (method) => {
      const answer = await gateway
        .fixture()
        .send({ method, target: '/src/a.ts', origin: null, site: null });

      expect(answer.status).toBe(403);
      expect(gateway.dev().requests).toHaveLength(0);
    },
  );
});

/** A handshake as Chrome sends it: no Sec-Fetch-Site, the page's origin, the session cookie. */
function handshake(
  params: {
    host?: string | string[];
    origin?: string | null;
    site?: string | null;
    cookie?: string | null;
    target?: string;
    replace?: Record<string, string | null>;
  } = {},
) {
  const { target, replace = {}, cookie: cookieChoice, ...choices } = params;
  const cookie = cookieChoice === undefined ? gateway.cookie() : (cookieChoice ?? undefined);
  const standard = handshakeHeaders();
  const lines: string[] = [];

  for (let index = 0; index < standard.length; index += 2) {
    const name = standard[index] ?? '';
    const replaced = replace[name];

    if (replaced === null) continue;

    lines.push(name, replaced ?? standard[index + 1] ?? '');
  }

  return openHandshake({
    port: gateway.fixture().port,
    ...(target !== undefined && { target }),
    headers: gateway.fixture().headers({ site: null, ...choices, cookie, extra: lines }),
  });
}

/** A refused handshake: the connection is dropped with no answer, and Vite was never asked. */
async function expectDropped(socket: ReturnType<typeof handshake>) {
  expect(await socket.head).toBe('');
  expect(await socket.closed).toBe(true);
  expect(gateway.dev().upgrades).toHaveLength(0);
}

/** An open socket that the gateway ended: the browser's side hung up and so did Vite's. */
async function expectEnded(socket: ReturnType<typeof handshake>) {
  expect(await socket.closed).toBe(true);
  await expect.poll(() => gateway.dev().openSockets(), { timeout: SOCKET_WAIT_MS }).toBe(0);
}

describe('the hot-update socket class', () => {
  it('opens for a browser handshake with the session, and echoes both ways', async () => {
    const socket = handshake();

    expect(await socket.head).toMatch(/^HTTP\/1\.1 101 /);
    expect(await socket.send('hello')).toBe('hello');
    expect(gateway.dev().upgrades).toHaveLength(1);
    socket.socket.destroy();
  });

  it('also opens when Sec-Fetch-Site is sent and says same-origin', async () => {
    const socket = handshake({ site: 'same-origin' });

    expect(await socket.head).toMatch(/^HTTP\/1\.1 101 /);
    socket.socket.destroy();
  });

  it('gives the dev server its own Host, the upgrade and three handshake headers, and the token query', async () => {
    const socket = handshake({ target: '/?token=abc123' });

    await socket.head;

    const [seen] = gateway.dev().upgrades;

    expect(seen?.url).toBe('/?token=abc123');
    expect(seen?.headers).toEqual({
      host: `127.0.0.1:${gateway.dev().port}`,
      upgrade: 'websocket',
      connection: 'Upgrade',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'sec-websocket-version': '13',
      'sec-websocket-protocol': 'vite-hmr',
    });
    socket.socket.destroy();
  });

  it.each([
    ['a foreign Host', { host: 'evil.test' }],
    ['a Host sent twice', { host: ['127.0.0.1:1', '127.0.0.1:1'] }],
    ['no Origin', { origin: null }],
    ['a foreign Origin', { origin: 'http://evil.test' }],
    ['a null Origin', { origin: 'null' }],
    ['the Origin of another local port', { origin: 'http://127.0.0.1:1' }],
    ['a cross-site fetch', { site: 'cross-site' }],
    ['a same-site fetch from another local port', { site: 'same-site' }],
    ['a navigation fetch', { site: 'none' }],
    ['no session cookie', { cookie: null }],
    ['a forged session cookie', { cookie: `sheavly_ui=${'A'.repeat(43)}` }],
    ['a cookie that is not the session', { cookie: 'other=1' }],
  ])('is dropped for %s, and the dev server is not asked', async (_name, defect) => {
    await expectDropped(handshake(defect));
  });

  it.each([
    ['another path', '/x?token=t'],
    ['a path of the API', '/api/conversations'],
    ['the exchange path', '/session'],
    ['a dot segment', '/a/../?token=t'],
    ['an absolute-form target', 'http://127.0.0.1/?token=t'],
  ])('is dropped for %s', async (_name, target) => {
    await expectDropped(handshake({ target }));
  });

  it.each([
    ['another upgrade', { Upgrade: 'h2c' }],
    ['no key', { 'Sec-WebSocket-Key': null }],
    ['a key of the wrong shape', { 'Sec-WebSocket-Key': 'short' }],
    ['no version', { 'Sec-WebSocket-Version': null }],
    ['another version', { 'Sec-WebSocket-Version': '8' }],
    ['no protocol', { 'Sec-WebSocket-Protocol': null }],
    ['another protocol', { 'Sec-WebSocket-Protocol': 'chat' }],
  ])('is dropped for %s, which is not a handshake Vite sends', async (_name, replace) => {
    await expectDropped(handshake({ replace }));
  });

  it('is dropped once the session has gone idle', async () => {
    gateway.fixture().clock.now += 3 * 60 * 60 * 1000;

    await expectDropped(handshake());
  });

  it('is dropped when nothing listens at the dev server, and the gateway goes on', async () => {
    await gateway.dev().close();

    const socket = handshake();

    expect(await socket.head).toBe('');
    expect(await socket.closed).toBe(true);
    expect(gateway.fixture().unexpected).toEqual([]);
  });
});

describe('a hot-update socket that is open', () => {
  it('ends when its session is logged out', async () => {
    const socket = handshake();

    await socket.head;
    expect(gateway.dev().openSockets()).toBe(1);

    const answer = await gateway.fixture().send({
      method: 'DELETE',
      target: '/session',
      cookie: gateway.cookie(),
    });

    expect(answer.status).toBe(204);
    await expectEnded(socket);
  });

  it('ends when the gateway closes', async () => {
    const socket = handshake();

    await socket.head;
    await gateway.fixture().gateway.close();
    await expectEnded(socket);
  });

  it('ends on both sides when the browser leaves', async () => {
    const socket = handshake();

    await socket.head;
    socket.socket.destroy();
    await expect.poll(() => gateway.dev().openSockets(), { timeout: SOCKET_WAIT_MS }).toBe(0);
  });
});
