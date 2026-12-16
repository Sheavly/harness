import { connect } from 'node:net';
import { KEPT_OPEN_MARKER, SOCKET_WAIT_MS, WEBSOCKET_KEY } from './dev-server.constants.js';

/**
 * Sends a WebSocket handshake to 127.0.0.1 as a browser would, with the headers given (a flat
 * name, value list), and reports what comes back. `head` is the server's answer up to the end of
 * its head, or an empty string when it hung up with nothing, which is how the gateway refuses.
 * After a `101`, `send` writes text and resolves with what the far side echoes. `closed` resolves
 * when the connection ends, with true when the server hung up and false when the test gave up on
 * a server that kept it open. Tests only.
 */
export function openHandshake(params: { port: number; target?: string; headers: string[] }) {
  const { port, target = '/?token=t', headers } = params;
  const socket = connect({ host: '127.0.0.1', port });
  let received = '';
  let waiting: ((text: string) => void) | undefined;
  let headDone: (text: string) => void = () => undefined;
  const head = new Promise<string>((resolve) => {
    headDone = resolve;
  });
  let keptOpen = false;
  const closed = new Promise<boolean>((resolve) => {
    socket.on('close', () => resolve(!keptOpen));
  });
  const lines = headers.flatMap((_value, index) =>
    index % 2 === 0 ? [`${headers[index]}: ${headers[index + 1]}`] : [],
  );

  socket.on('connect', () =>
    socket.write(`GET ${target} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`),
  );
  let headSeen = false;

  socket.on('data', (chunk: Buffer) => {
    const text = chunk.toString('latin1');

    if (headSeen) {
      waiting?.(text);

      return;
    }

    received += text;

    const end = received.indexOf('\r\n\r\n');

    if (end === -1) return;

    headSeen = true;
    headDone(received.slice(0, end + 4));

    if (received.length > end + 4) waiting?.(received.slice(end + 4));
  });
  socket.on('error', () => undefined);
  socket.on('close', () => headDone(received));
  // A server that neither answers nor hangs up is a failure to see, not an empty answer.
  socket.setTimeout(SOCKET_WAIT_MS, () => {
    keptOpen = true;
    headDone(KEPT_OPEN_MARKER);
    socket.destroy();
  });

  return {
    socket,
    head,
    closed,
    /** Writes `text` and resolves with what comes back after the head. */
    send: (text: string) =>
      new Promise<string>((resolve) => {
        waiting = resolve;
        socket.write(text);
      }),
  };
}

/** The handshake headers a browser sends for the hot-update socket, after the ones a test sets. */
export function handshakeHeaders(): string[] {
  return [
    'Upgrade',
    'websocket',
    'Connection',
    'Upgrade',
    'Sec-WebSocket-Key',
    WEBSOCKET_KEY,
    'Sec-WebSocket-Version',
    '13',
    'Sec-WebSocket-Protocol',
    'vite-hmr',
  ];
}
