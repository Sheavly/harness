import { connect, type Socket } from 'node:net';
import { RAW_EXCHANGE_GIVE_UP_MS, WATCH_GIVE_UP_MS } from './raw-socket.constants.js';

/**
 * Connects to 127.0.0.1 and collects everything the server sends as text. `closed` resolves with
 * it when the connection ends, or when `giveUpMs` goes by without the server closing it (the
 * socket is then destroyed). `onData` sees the text so far after each chunk.
 */
function connectAndCollect(params: {
  port: number;
  giveUpMs: number;
  onData?: (received: string, socket: Socket) => void;
}): { socket: Socket; closed: Promise<string> } {
  const socket = connect({ host: '127.0.0.1', port: params.port });
  const closed = new Promise<string>((resolve) => {
    let received = '';

    socket.setTimeout(params.giveUpMs, () => socket.destroy());
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('latin1');
      params.onData?.(received, socket);
    });
    socket.on('error', () => undefined);
    socket.on('close', () => resolve(received));
  });

  return { socket, closed };
}

/**
 * What a raw connection to 127.0.0.1 gets for exactly these bytes: everything the server sends
 * until it hangs up (or three seconds go by). For requests node's own client refuses to write:
 * two lengths, a length and a chunked framing, folded headers, pipelined requests. Tests only.
 */
export function rawExchange(params: { port: number; bytes: string }): Promise<string> {
  const { socket, closed } = connectAndCollect({
    port: params.port,
    giveUpMs: RAW_EXCHANGE_GIVE_UP_MS,
  });

  socket.on('connect', () => socket.write(params.bytes));

  return closed;
}

/** Whether a TCP connection to the address is accepted. Tests only. */
export function canConnect(params: { host: string; port: number }): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(params);

    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

/**
 * Opens a connection and says how long the server let it live: `send` goes out at once, then
 * `drip` goes out one character every `everyMs`, and the result is what the server sent and the
 * milliseconds until it closed the connection. A server that never closes it is given up on after
 * `WATCH_GIVE_UP_MS`, so a missing limit shows as a long time, not a hung test. Tests only.
 */
export async function watchConnection(params: {
  port: number;
  send?: string;
  drip?: { text: string; everyMs: number };
}): Promise<{ received: string; elapsedMs: number }> {
  const startedAt = performance.now();
  const { socket, closed } = connectAndCollect({ port: params.port, giveUpMs: WATCH_GIVE_UP_MS });
  let dripped = 0;
  const timer = setInterval(() => {
    const next = params.drip?.text[dripped];

    dripped += 1;

    if (next === undefined || socket.destroyed) return;

    socket.write(next);
  }, params.drip?.everyMs ?? WATCH_GIVE_UP_MS);

  socket.on('connect', () => {
    if (params.send !== undefined) socket.write(params.send);
  });

  const received = await closed;

  clearInterval(timer);

  return { received, elapsedMs: performance.now() - startedAt };
}

/**
 * Sends `head`, and sends `body` only once the server has answered `100 Continue`, as a client
 * that asked with `Expect: 100-continue` does. Returns everything the server sent until it hung up,
 * so a test sees whether `100 Continue` came, and what came after it. `head` should ask for
 * `Connection: close`. A server that never says `100 Continue` and never answers is given up on.
 * Tests only.
 */
export function continueExchange(params: {
  port: number;
  head: string;
  body: string;
}): Promise<string> {
  let bodySent = false;
  const { socket, closed } = connectAndCollect({
    port: params.port,
    giveUpMs: WATCH_GIVE_UP_MS,
    onData: (received) => {
      if (bodySent || !received.includes(' 100 Continue\r\n\r\n')) return;

      bodySent = true;
      socket.write(params.body);
    },
  });

  socket.on('connect', () => socket.write(params.head));

  return closed;
}
