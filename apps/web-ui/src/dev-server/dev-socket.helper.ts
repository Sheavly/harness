import type { IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { LiveStreams } from '../gateway/live-streams.service.js';
import { headerValues } from '../http-headers/header-values.utils.js';
import {
  CRLF,
  DEV_CONNECT_TIMEOUT_MS,
  DEV_SOCKET_HEADERS,
  DEV_SOCKET_UPGRADE,
} from './dev-server.constants.js';
import type { DevServerTarget, DevSocketLimits } from './dev-server.types.js';

/**
 * The handshake the dev server gets, written from nothing: its own Host, the upgrade, and the
 * three WebSocket headers whose values have the shape of Vite's own. Undefined when the browser's
 * request is not exactly that, so a handshake that asks for anything else is never forwarded.
 */
function handshakeHead(params: {
  request: IncomingMessage;
  target: DevServerTarget;
}): string | undefined {
  const { request, target } = params;
  const upgrades = headerValues({ rawHeaders: request.rawHeaders, name: 'upgrade' });
  const lines = [
    `GET ${request.url ?? '/'} HTTP/1.1`,
    `Host: ${target.hostHeader}`,
    `Upgrade: ${DEV_SOCKET_UPGRADE}`,
    'Connection: Upgrade',
  ];

  if (upgrades.length !== 1 || upgrades[0]?.toLowerCase() !== DEV_SOCKET_UPGRADE) return undefined;

  for (const [name, shape] of Object.entries(DEV_SOCKET_HEADERS)) {
    const values = headerValues({ rawHeaders: request.rawHeaders, name });
    const [value] = values;

    if (values.length !== 1 || value === undefined || !shape.test(value)) return undefined;

    lines.push(`${name}: ${value}`);
  }

  return lines.join(CRLF) + CRLF + CRLF;
}

/**
 * Pipes a hot-update socket that has passed the checks and has a session to the dev server. The
 * socket is tied to its session in `streams`, so a logout, the end of the session or the gateway
 * closing ends it, and a session that holds more than `limits.maxSocketsPerSession` loses its
 * oldest. A socket that carries no byte for `limits.socketIdleMs`, or more than
 * `limits.socketMaxBytes` in all, is ended. Both sides end together when either does; nothing from
 * either is logged.
 */
export function forwardDevSocket(params: {
  request: IncomingMessage;
  socket: Socket;
  head: Buffer;
  target: DevServerTarget;
  sessionKey: string;
  streams: LiveStreams;
  limits: DevSocketLimits;
}): void {
  const { request, socket, head, target, sessionKey, streams, limits } = params;
  const handshake = handshakeHead({ request, target });

  if (handshake === undefined) {
    socket.destroy();

    return;
  }

  const upstream = connect({ host: target.host, port: target.port });
  const end = () => {
    socket.destroy();
    upstream.destroy();
  };

  let carried = head.length;
  const count = (chunk: Buffer) => {
    carried += chunk.length;

    if (carried > limits.socketMaxBytes) end();
  };

  streams.add({ sessionKey, response: socket, socket: true });
  streams.limitSockets({ sessionKey, max: limits.maxSocketsPerSession });
  upstream.setTimeout(DEV_CONNECT_TIMEOUT_MS, end);
  upstream.once('connect', () => {
    // From here a socket that says nothing is idle, on either side: a live one is pinged.
    upstream.setTimeout(limits.socketIdleMs, end);
    socket.setTimeout(limits.socketIdleMs, end);
    upstream.write(handshake);

    if (head.length > 0) upstream.write(head);

    socket.on('data', count);
    upstream.on('data', count);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  socket.on('error', end);
  socket.on('close', end);
  upstream.on('error', end);
  upstream.on('close', end);
}
