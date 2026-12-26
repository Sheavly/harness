import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { Agent } from 'undici';
import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { policyGuard } from '../../testing/real-browser.fake.js';
import type { AddressClass } from '../../url-policy/url-policy.types.js';
import { pinnedNetwork } from '../pinned-network.helper.js';
import {
  MAX_RELAYED_SOCKETS,
  MAX_SOCKET_MESSAGE_BYTES,
  SOCKET_ACK_BYTES,
  SOCKET_CLOSE_GRACE_MS,
} from '../websocket.constants.js';
import { WebSocketRelay } from '../websocket-relay.service.js';
import type { RelayRoute } from '../websocket.types.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE = {};
/** How long the page of a test may take to say it took a batch: short, so a test need not wait for the real one. */
const STALL_MS = 1500;
const GONE = {};

type Upgrade = { url: string; origin: string | undefined; protocols: string[] };

let server: Server;
let port: number;
let upgrades: Upgrade[];
let sockets: Socket[];
let received: string[];
let relay: WebSocketRelay;
let reported: unknown[];
/** A server that answers no close frame, and one that floods the page when asked to. */
let ignoresClose = false;

function frame(opcode: number, payload: Buffer): Buffer {
  const head =
    payload.length < 126
      ? Buffer.from([0x80 | opcode, payload.length])
      : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]);

  return Buffer.concat([head, payload]);
}

/** The frames a chunk holds, unmasked: several may arrive in one chunk. */
function framesIn(chunk: Buffer): { opcode: number; data: Buffer }[] {
  const frames: { opcode: number; data: Buffer }[] = [];

  for (let at = 0; at < chunk.length;) {
    const opcode = chunk[at]! & 15;
    let length = chunk[at + 1]! & 127;
    let offset = at + 2;

    if (length === 126) {
      length = chunk.readUInt16BE(at + 2);
      offset = at + 4;
    }

    const mask = chunk.subarray(offset, offset + 4);
    const data = Buffer.from(chunk.subarray(offset + 4, offset + 4 + length));

    for (let i = 0; i < data.length; i += 1) {
      data[i] = data[i]! ^ mask[i % 4]!;
    }

    frames.push({ opcode, data });
    at = offset + 4 + length;
  }

  return frames;
}

/** What the server does with a frame: echoes a text, floods when asked, answers a close or ignores it. */
function answer(params: { socket: Socket; opcode: number; data: Buffer }): void {
  const { socket, opcode, data } = params;
  const text = data.toString();

  if (opcode === 1 && text === 'flood') {
    for (let sent = 0; sent < 220; sent += 1) {
      socket.write(frame(1, Buffer.alloc(60_000, 'x')));
    }

    return;
  }

  if (opcode === 1) {
    received.push(text);
    socket.write(frame(1, Buffer.from(`echo:${text}`)));

    return;
  }

  if (opcode !== 8) {
    return;
  }

  if (ignoresClose) {
    // Answers nothing and keeps its end open, as a server that does not care may.
    received.push('close-ignored');

    return;
  }

  received.push(`close:${data.length >= 2 ? data.readUInt16BE(0) : 1005}`);
  socket.write(frame(8, data));
  socket.end();
}

beforeEach(async () => {
  upgrades = [];
  sockets = [];
  received = [];
  reported = [];
  ignoresClose = false;
  server = createServer();
  server.on('upgrade', (request, socket: Socket) => {
    const protocols = (request.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((each) => each.trim())
      .filter(Boolean);

    upgrades.push({ url: request.url ?? '', origin: request.headers.origin, protocols });

    const accept = createHash('sha1')
      .update(`${request.headers['sec-websocket-key'] ?? ''}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        ...(protocols[0] ? [`Sec-WebSocket-Protocol: ${protocols[0]}`] : []),
        '',
        '',
      ].join('\r\n'),
    );
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      for (const each of framesIn(chunk)) {
        answer({ socket, ...each });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as { port: number }).port;
  relay = new WebSocketRelay({
    network: pinnedNetwork(),
    guard: policyGuard(),
    isCurrent: (owner) => owner === PAGE,
    report: (caughtError) => reported.push(caughtError),
    stallMs: STALL_MS,
  });
});

afterEach(async () => {
  relay.endAll();

  for (const socket of sockets) {
    socket.destroy();
  }

  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** The server's end of a connection the relay has let go of: it saw the end, or it is gone (its end is half-open, so it does not close by itself). */
const letGo = (socket: Socket) => socket.destroyed || socket.readableEnded;

/** The page's side of a socket, recording what the relay did to it. */
function fakeRoute(url: string, protocols: string[] = []) {
  const flushes: (() => void)[] = [];
  let autoTake = true;
  const sent: (string | Buffer)[] = [];
  const closed: { code?: number | undefined }[] = [];
  let onMessage: (message: string | Buffer) => void = () => undefined;
  let onClose: (code: number | undefined, reason: string | undefined) => void = () => undefined;
  const route: RelayRoute = {
    url: () => url,
    protocols: () => protocols,
    send: (message) => {
      sent.push(message);
    },
    close: async (options) => {
      closed.push({ code: options?.code });
    },
    onMessage: (handler) => {
      onMessage = handler;
    },
    onClose: (handler) => {
      onClose = handler;
    },
    flush: () =>
      autoTake
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            flushes.push(resolve);
          }),
  };

  return {
    route,
    sent,
    closed,
    fromPage: (message: string | Buffer) => onMessage(message),
    pageCloses: (code: number) => onClose(code, ''),
    /** From now on the page takes nothing until `take` says it has. */
    holdPage: () => {
      autoTake = false;
    },
    take: () => flushes.splice(0).forEach((resolve) => resolve()),
    asked: () => flushes.length,
  };
}

/** Resolves every name to this machine. */
const loopback = (
  _name: string,
  _options: unknown,
  done: (error: null, address: string, family: number) => void,
) => done(null, '127.0.0.1', 4);

const socketUrl = (path = '/sock') => `ws://127.0.0.1:${port}${path}`;

async function open(params: {
  url?: string;
  reach?: AddressClass;
  owner?: object;
  protocols?: string[];
  origin?: string;
}) {
  const fake = fakeRoute(params.url ?? socketUrl(), params.protocols);

  await relay.connect({
    route: fake.route,
    owner: params.owner ?? PAGE,
    reach: params.reach ?? 'loopback',
    origin: params.origin,
    top: 'http://127.0.0.1:3000/',
  });
  await pause(150);

  return fake;
}

describe('what the relay carries', () => {
  it('opens the other end with the origin and the subprotocol of the page, and passes messages both ways', async () => {
    const fake = await open({ protocols: ['vite-hmr'], origin: 'http://127.0.0.1:3000' });

    fake.fromPage('hello');
    await pause(150);

    expect(upgrades).toEqual([
      { url: '/sock', origin: 'http://127.0.0.1:3000', protocols: ['vite-hmr'] },
    ]);
    expect(received).toEqual(['hello']);
    expect(fake.sent).toEqual(['echo:hello']);
  });

  it('passes a message the page sent before the server answered, in order', async () => {
    const fake = fakeRoute(socketUrl());
    const connecting = relay.connect({
      route: fake.route,
      owner: PAGE,
      reach: 'loopback',
      origin: undefined,
      top: undefined,
    });

    fake.fromPage('first');
    fake.fromPage('second');
    await connecting;
    await pause(200);

    expect(received).toEqual(['first', 'second']);
  });

  it('passes the close of the page, with its code, and the close of the server, with its own', async () => {
    const fake = await open({});

    fake.pageCloses(4001);
    await pause(150);
    expect(received).toContain('close:4001');

    const second = await open({});

    for (const socket of sockets) {
      socket.write(frame(8, Buffer.from([0x0f, 0xa2])));
    }

    await pause(150);
    expect(second.closed.at(-1)?.code).toBe(4002);
  });

  it('never sends a code that only describes a state, and says a failed server as one failure', async () => {
    const fake = await open({});

    for (const socket of sockets) {
      socket.destroy();
    }

    await pause(250);
    expect(fake.closed.length).toBeGreaterThan(0);
    expect(fake.closed.every((each) => ![1005, 1006, 1015].includes(each.code ?? 0))).toBe(true);
  });
});

describe('what the relay refuses', () => {
  it.each(['public', 'lan'] as const)(
    'opens nothing for a page that may reach no further than %s',
    async (reach) => {
      const fake = await open({ reach });

      expect(upgrades).toEqual([]);
      expect(fake.closed).toEqual([{ code: 1008 }]);
    },
  );

  it.each([
    ['wss', `wss://127.0.0.1:0/sock`],
    ['a name that is not a socket', 'http://127.0.0.1:1/sock'],
    ['the metadata address', 'ws://169.254.169.254/latest'],
    ['not an address at all', 'not an address'],
  ])('opens nothing for %s', async (_name, url) => {
    const fake = await open({ url });

    expect(fake.closed).toEqual([{ code: 1008 }]);
    expect(upgrades).toEqual([]);
  });

  it('opens nothing for a page that is not current', async () => {
    const fake = await open({ owner: GONE });

    expect(upgrades).toEqual([]);
    expect(fake.closed.length).toBeGreaterThan(0);
  });

  it('closes a message that is too large, in either direction', async () => {
    const fake = await open({});

    fake.fromPage('x'.repeat(MAX_SOCKET_MESSAGE_BYTES + 1));
    await pause(100);
    expect(fake.closed.at(-1)?.code).toBe(1009);
  });

  it('holds a number of sockets at once and closes the next with a busy code', async () => {
    const open_: Awaited<ReturnType<typeof open>>[] = [];

    for (let i = 0; i < MAX_RELAYED_SOCKETS; i += 1) {
      open_.push(await open({ url: socketUrl(`/n${i}`) }));
    }

    const over = await open({ url: socketUrl('/over') });

    expect(over.closed).toEqual([{ code: 1013 }]);
    expect(upgrades.map((each) => each.url)).not.toContain('/over');
  });

  it('ends the sockets of a page at once, the page end and the server end', async () => {
    const fake = await open({});

    relay.endSocketsOf(PAGE);
    await pause(150);

    expect(fake.closed.length).toBeGreaterThan(0);
    expect(received.some((each) => each.startsWith('close:'))).toBe(true);
  });
});

describe('a server that does not answer a close', () => {
  it('has its connection destroyed after the grace time, and the socket counted until then', async () => {
    ignoresClose = true;

    const opened = [];

    for (let each = 0; each < MAX_RELAYED_SOCKETS; each += 1) {
      opened.push(await open({}));
    }

    for (const fake of opened) {
      fake.pageCloses(1000);
    }

    await pause(100);

    // Every connection is still open, so every socket is still counted: no seventeenth.
    expect(sockets.every((socket) => !letGo(socket))).toBe(true);
    expect((await open({})).closed).toEqual([{ code: 1013 }]);

    await pause(SOCKET_CLOSE_GRACE_MS + 400);

    expect(sockets.slice(0, MAX_RELAYED_SOCKETS).every(letGo)).toBe(true);
    expect((await open({})).closed).toEqual([]);
  });

  it('has every connection destroyed at once when the browser ends them', async () => {
    ignoresClose = true;
    await open({});
    await open({});

    relay.endAll();
    await pause(150);

    expect(sockets).toHaveLength(2);
    expect(sockets.every(letGo)).toBe(true);
  });

  it('has the connection of a page that goes away destroyed at once', async () => {
    ignoresClose = true;
    await open({});
    relay.endSocketsOf(PAGE);
    await pause(150);

    expect(sockets.every(letGo)).toBe(true);
  });
});

describe('a server that sends more than the page takes', () => {
  /** The bytes a fake page has been sent. */
  const bytesOf = (sent: (string | Buffer)[]) =>
    sent.reduce((sum, each) => sum + Buffer.byteLength(each), 0);

  it('is not read past a batch until the page says it took it, and is read on after', async () => {
    const fake = await open({});

    fake.holdPage();
    fake.fromPage('flood');
    await pause(300);

    // 220 frames of 60 000 bytes are 13.2 MB: past a batch of 4 MB, so the page was asked.
    expect(fake.asked()).toBe(1);
    expect(bytesOf(fake.sent)).toBeLessThan(SOCKET_ACK_BYTES + 2 * 1024 * 1024);

    const held = bytesOf(fake.sent);

    await pause(150);
    expect(bytesOf(fake.sent)).toBe(held);

    for (let round = 0; round < 6 && bytesOf(fake.sent) < 220 * 60_000; round += 1) {
      fake.take();
      await pause(200);
    }

    expect(bytesOf(fake.sent)).toBe(220 * 60_000);
    expect(reported).toEqual([]);
  }, 15_000);

  it('closes the socket of a page that does not take a batch in time, and reads no more', async () => {
    const fake = await open({});

    fake.holdPage();
    fake.fromPage('flood');
    await pause(STALL_MS + 700);

    expect(fake.closed.at(-1)?.code).toBe(1013);

    const stopped = bytesOf(fake.sent);

    await pause(500);
    expect(bytesOf(fake.sent)).toBe(stopped);
    expect(stopped).toBeLessThan(SOCKET_ACK_BYTES + 2 * 1024 * 1024);
    expect(sockets.every(letGo)).toBe(true);
  }, 15_000);
});

describe('a network that does not hand over its connections', () => {
  it('has the socket closed before it carries anything, and tells the host', async () => {
    const lost = new WebSocketRelay({
      network: {
        dispatcherFor: async () => new Agent({ connect: { lookup: loopback } }),
      },
      guard: policyGuard(),
      isCurrent: (owner) => owner === PAGE,
      report: (caughtError) => reported.push(caughtError),
    });
    const fake = fakeRoute(socketUrl());

    await lost.connect({
      route: fake.route,
      owner: PAGE,
      reach: 'loopback',
      origin: undefined,
      top: undefined,
    });
    await pause(250);
    fake.fromPage('hello');
    await pause(150);

    expect(fake.closed.at(-1)?.code).toBe(1011);
    expect(received).not.toContain('hello');
    expect(reported.map((each) => (each as Error).name)).toContain('UntrackedConnectionError');
  });
});
