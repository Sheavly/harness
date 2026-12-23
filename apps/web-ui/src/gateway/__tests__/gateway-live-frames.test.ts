import { followFrames } from '@sheavly/client/live/follow-frames.helper';
import { until } from '@sheavly/testing/wait/until.fake';
import { describe, expect, it } from 'vitest';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { gatewayClientOf } from '../../testing/gateway-client.fake.js';
import {
  liveFrameBytes,
  pumpWhileDraining,
  serveLiveChunks,
} from '../../testing/live-backend.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';

// The live frames route through the whole gateway, with a session: forwarded as a binary stream
// that is never buffered, never capped by volume, ended by either side leaving, and held to every
// check a private route is.
const gateway = useLoggedInGateway();

const TARGET = `/api/conversations/${SCRIPTED_ID}/live`;
const BODY = '{"streams":["cam.view"]}';
const JSON_HEADERS = ['Content-Type', 'application/json', 'Content-Length', String(BODY.length)];

/** Opens the live route as the page does, raw, with `cookie` (the session's unless it is given). */
function openLive(params: { cookie?: string | undefined } = {}) {
  const fixture = gateway.current();
  const call = fixture.open({
    method: 'QUERY',
    target: TARGET,
    cookie: 'cookie' in params ? params.cookie : gateway.cookie(),
    extra: JSON_HEADERS,
  });

  call.request.end(BODY);

  return call;
}

/** The page's client over the real gateway, and the frames the backend's answer holds. */
function followedThroughGateway() {
  const { client } = gatewayClientOf({ fixture: gateway.current(), cookie: gateway.cookie() });

  return followFrames({ client, id: SCRIPTED_ID, streams: ['cam.view'] });
}

describe('the live frames route through the gateway', () => {
  it('reaches the page frame by frame, in order, while the backend holds the stream open', async () => {
    const fixture = gateway.current();

    serveLiveChunks({
      backend: fixture.backend,
      chunks: [0, 1, 2].map((seq) => liveFrameBytes({ seq, size: 100 + seq })),
    });

    const reader = await followedThroughGateway();
    const seen: [number, number][] = [];

    // The backend never ends the stream: each frame is read while it is still open.
    for (let frame = 0; frame < 3; frame += 1) {
      const next = await reader.next();

      if (next.done) break;

      seen.push([next.value.header.seq, next.value.bytes.byteLength]);
    }

    expect(seen).toEqual([
      [0, 100],
      [1, 101],
      [2, 102],
    ]);

    const [reached] = fixture.backend.requests;

    // The gateway added the token and kept the cookie to itself, and rebuilt the request.
    expect(reached?.method).toBe('QUERY');
    expect(reached?.url).toBe(TARGET.replace('/api', ''));
    expect(reached?.headers.authorization).toBe(`Bearer ${BACKEND_TOKEN}`);
    expect(reached?.headers.cookie).toBeUndefined();
    expect(fixture.backend.bodyOf(reached!).toString()).toBe(BODY);
    await reader.return(undefined);
  });

  it('answers as an inert binary stream: nosniff, no-store, the download sandbox, no disposition', async () => {
    serveLiveChunks({ backend: gateway.current().backend, chunks: [liveFrameBytes({ seq: 0 })] });

    const response = await openLive().response;

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(response.headers['content-disposition']).toBeUndefined();
    expect(response.headers['set-cookie']).toBeUndefined();
    response.destroy();
  });

  it('is not cut by a volume or a time limit: 48 MiB of frames cross in order', async () => {
    const frames = 48;
    const size = 1024 * 1024;

    serveLiveChunks({
      backend: gateway.current().backend,
      chunks: Array.from({ length: frames }, (_, seq) => liveFrameBytes({ seq, size })),
    });

    const reader = await followedThroughGateway();
    const seqs: number[] = [];

    for (let frame = 0; frame < frames; frame += 1) {
      const next = await reader.next();

      if (next.done) break;

      seqs.push(next.value.header.seq);
    }

    expect(seqs).toEqual(Array.from({ length: frames }, (_, seq) => seq));
    await reader.return(undefined);
  });

  it('does not buffer for a page that stalls: the backend is made to wait, and goes on when it reads', async () => {
    const { backend } = gateway.current();
    const pump = pumpWhileDraining({ backend, chunkBytes: 1024 * 1024, total: 512 * 1024 * 1024 });
    const response = await openLive().response;

    // The page reads nothing. The backend must come to a stop long before it has sent 512 MiB.
    response.pause();
    await until(() => pump.stalledAt() !== undefined, 10_000);
    await new Promise((resolve) => setTimeout(resolve, 200));

    const stalled = pump.written();

    expect(stalled).toBeLessThan(96 * 1024 * 1024);

    // Nothing more is taken from it while the page does not read.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(pump.written()).toBe(stalled);

    // The page reads again, and the backend is let go on: the wait was flow control, not a loss.
    response.resume();
    await until(() => pump.written() > stalled + 8 * 1024 * 1024, 10_000);
    response.destroy();
  });

  it('ends at the backend when the page leaves', async () => {
    const { backend } = gateway.current();

    serveLiveChunks({ backend, chunks: [liveFrameBytes({ seq: 0 })] });

    const response = await openLive().response;

    expect(backend.requests[0]?.aborted).toBe(false);
    response.destroy();
    await until(() => backend.requests[0]?.aborted === true);
  });

  it('ends at the page when the session ends, and with it the stream', async () => {
    const fixture = gateway.current();

    serveLiveChunks({ backend: fixture.backend, chunks: [liveFrameBytes({ seq: 0 })] });

    const response = await openLive().response;
    let closed = false;

    response.on('close', () => {
      closed = true;
    });
    response.on('error', () => undefined);
    response.resume();

    await fixture.send({ method: 'DELETE', target: '/session', cookie: gateway.cookie() });
    await until(() => closed);
    await until(() => fixture.backend.requests[0]?.aborted === true);
  });

  it('holds the last bytes of a write that start the token until the next write, then releases them whole', async () => {
    const { backend } = gateway.current();
    const prefix = Buffer.from(BACKEND_TOKEN).subarray(0, 4);
    // A frame whose payload ENDS in the first bytes of the token: the scanner cannot yet tell
    // whether the next write completes the token, so it holds exactly those bytes back.
    const first = liveFrameBytes({
      seq: 0,
      payload: Uint8Array.from(Buffer.concat([Buffer.from('PNG-body-'), prefix])),
    });
    const second = liveFrameBytes({ seq: 1 });
    let write: () => void = () => undefined;
    const second_write = new Promise<void>((resolve) => {
      write = resolve;
    });

    backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.write(first);
      void second_write.then(() => response.write(second));
    });

    const response = await openLive().response;
    const received: Buffer[] = [];
    const total = () => Buffer.concat(received).length;

    response.on('data', (chunk: Buffer) => received.push(chunk));
    response.on('error', () => undefined);

    // The first frame arrives without its last four bytes, and stays so with no timer to flush it.
    await until(() => total() > 0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(total()).toBe(first.byteLength - prefix.length);

    // The next write shows the held bytes are no token: both frames are released, whole and in order.
    write();
    await until(() => total() === first.byteLength + second.byteLength);
    expect(Buffer.concat(received).equals(Buffer.concat([first, second]))).toBe(true);
    response.destroy();
  });

  it('is stopped when a backend frame carries the token, split across writes or not, and the page never sees it', async () => {
    const token = Buffer.from(BACKEND_TOKEN);

    for (const split of [false, true]) {
      const fixture = gateway.current();
      const leaking = liveFrameBytes({
        seq: 1,
        payload: Uint8Array.from(Buffer.concat([Buffer.from('PNG'), token])),
      });
      const cut = leaking.byteLength - Math.floor(token.length / 2);

      fixture.backend.requests.length = 0;
      serveLiveChunks({
        backend: fixture.backend,
        chunks: [
          liveFrameBytes({ seq: 0 }),
          ...(split ? [leaking.subarray(0, cut), leaking.subarray(cut)] : [leaking]),
        ],
      });

      const response = await openLive().response;
      const received: Buffer[] = [];

      response.on('data', (chunk: Buffer) => received.push(chunk));
      response.on('error', () => undefined);
      await new Promise((resolve) => response.once('close', resolve));

      // The stream was cut, and not a byte of the token, not even its start, reached the page.
      expect(Buffer.concat(received).includes(token.subarray(0, 4))).toBe(false);
      await until(() => fixture.backend.requests[0]?.aborted === true);
      expect(fixture.unexpected).toEqual([]);
    }
  });
});

describe('the live frames route is held to every check of a private route', () => {
  it('is refused without a session, for another Host or from another origin, and nothing reaches the backend', async () => {
    const fixture = gateway.current();
    const attempts = [
      { cookie: undefined },
      { cookie: 'sheavly_session=not-a-session' },
      { cookie: gateway.cookie(), host: 'evil.example' },
      { cookie: gateway.cookie(), origin: 'https://evil.example' },
      { cookie: gateway.cookie(), site: 'cross-site' },
    ];

    for (const attempt of attempts) {
      const answer = await fixture.send({
        method: 'QUERY',
        target: TARGET,
        extra: JSON_HEADERS,
        body: BODY,
        ...attempt,
      });

      expect(answer.status).toBe(403);
    }

    expect(fixture.backend.requests).toEqual([]);
  });

  it('takes no query, and only the JSON body of its route', async () => {
    const fixture = gateway.current();
    const withQuery = await fixture.send({
      method: 'QUERY',
      target: `${TARGET}?streams=cam.view`,
      cookie: gateway.cookie(),
      extra: JSON_HEADERS,
      body: BODY,
    });
    const notJson = await fixture.send({
      method: 'QUERY',
      target: TARGET,
      cookie: gateway.cookie(),
      extra: ['Content-Type', 'text/plain', 'Content-Length', String(BODY.length)],
      body: BODY,
    });

    expect([withQuery.status, notJson.status]).toEqual([404, 403]);
    expect(fixture.backend.requests).toEqual([]);
  });
});
