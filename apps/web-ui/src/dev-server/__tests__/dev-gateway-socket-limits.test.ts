import { describe, expect, it } from 'vitest';
import { SOCKET_WAIT_MS } from '../../testing/dev-server.constants.js';
import { useDevGateway } from '../../testing/use-dev-gateway.fake.js';
import { handshakeHeaders, openHandshake } from '../../testing/ws-handshake.fake.js';

// Each limit is tried on a gateway where the other two cannot act: a limit that is small beside a
// large one is seen alone, and a test that waits for it cannot pass because another one ended the
// socket first. The defaults are in the limits test.
const LARGE = { socketIdleMs: 60_000, socketMaxBytes: 1_000_000 };

/** A handshake with the given session, as Chrome sends it. */
function open(gateway: ReturnType<typeof useDevGateway>, cookie = gateway.cookie()) {
  return openHandshake({
    port: gateway.fixture().port,
    headers: gateway.fixture().headers({ site: null, cookie, extra: handshakeHeaders() }),
  });
}

describe('the hot-update sockets of one session', () => {
  const gateway = useDevGateway({ limits: { maxSocketsPerSession: 2, ...LARGE } });

  it('are at most the limit: the oldest is ended when one more opens', async () => {
    const first = open(gateway);

    await first.head;

    const second = open(gateway);

    await second.head;

    const third = open(gateway);

    expect(await third.head).toMatch(/^HTTP\/1\.1 101 /);
    expect(await first.closed).toBe(true);
    expect(await second.send('still open')).toBe('still open');
    expect(await third.send('also open')).toBe('also open');
    await expect.poll(() => gateway.dev().openSockets(), { timeout: SOCKET_WAIT_MS }).toBe(2);
    second.socket.destroy();
    third.socket.destroy();
  });

  it('are not counted with the sockets of another session', async () => {
    const other = await gateway.fixture().login();
    const mine = [open(gateway), open(gateway)];
    const theirs = open(gateway, other.cookie);

    for (const socket of [...mine, theirs]) {
      expect(await socket.head).toMatch(/^HTTP\/1\.1 101 /);
    }

    expect(await mine[0]?.send('a')).toBe('a');
    expect(await theirs.send('b')).toBe('b');

    for (const socket of [...mine, theirs]) socket.socket.destroy();
  });

  it('all end when the session logs out, whatever their number', async () => {
    const sockets = [open(gateway), open(gateway)];

    for (const socket of sockets) await socket.head;

    const answer = await gateway.fixture().send({
      method: 'DELETE',
      target: '/session',
      cookie: gateway.cookie(),
    });

    expect(answer.status).toBe(204);

    for (const socket of sockets) expect(await socket.closed).toBe(true);

    await expect.poll(() => gateway.dev().openSockets(), { timeout: SOCKET_WAIT_MS }).toBe(0);
  });
});

describe('a hot-update socket that says nothing', () => {
  const gateway = useDevGateway({
    limits: { maxSocketsPerSession: 8, socketIdleMs: 300, socketMaxBytes: 1_000_000 },
  });

  it('is ended after the idle time, and a socket that keeps talking is not', async () => {
    const quiet = open(gateway);
    const talking = open(gateway);

    await quiet.head;
    await talking.head;

    for (let round = 0; round < 6; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await talking.send('ping')).toBe('ping');
    }

    expect(await quiet.closed).toBe(true);
    expect(talking.socket.destroyed).toBe(false);
    talking.socket.destroy();
  });
});

describe('the bytes one hot-update socket may carry', () => {
  // The bytes count from the first one, the dev server's `101` (about 150) included.
  const gateway = useDevGateway({
    limits: { maxSocketsPerSession: 8, socketIdleMs: 60_000, socketMaxBytes: 1_000 },
  });

  it('end the socket once both directions together pass the limit', async () => {
    const socket = open(gateway);

    await socket.head;
    // Each echo carries the same bytes twice, there and back: 200 for a hundred, about 350 with the
    // `101`, so a second round is still under 1000 and 600 more bytes in one write are not.
    expect(await socket.send('a'.repeat(100))).toBe('a'.repeat(100));
    expect(await socket.send('b'.repeat(100))).toBe('b'.repeat(100));
    expect(socket.socket.destroyed).toBe(false);

    socket.socket.write('x'.repeat(600));

    expect(await socket.closed).toBe(true);
  });

  it('end a socket that sends more than the limit in a single write', async () => {
    const socket = open(gateway);

    await socket.head;
    socket.socket.write('y'.repeat(1_100));

    expect(await socket.closed).toBe(true);
  });
});
