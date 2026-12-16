import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { WEBSOCKET_GUID } from './dev-server.constants.js';
import type { DevServerSeen } from './testing.types.js';

type DevHandler = (context: { request: IncomingMessage; response: ServerResponse }) => void;

/**
 * A stand-in for Vite on 127.0.0.1: it records every request and every upgrade it gets (method,
 * target and the raw headers) and answers a page with a small HTML body. A test replaces the
 * answer with `handle` to send a redirect, hostile headers or half a body. An upgrade is answered
 * `101` the way a WebSocket server does and then echoes every byte it receives. Tests only.
 */
export async function startDevServer() {
  const requests: DevServerSeen[] = [];
  const upgrades: DevServerSeen[] = [];
  const sockets = new Set<Socket | Duplex>();
  let handler: DevHandler = ({ response }) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>dev page</title>');
  };
  const seen = (request: IncomingMessage): DevServerSeen => ({
    method: request.method ?? '',
    url: request.url ?? '',
    headers: request.headers,
    rawHeaders: request.rawHeaders,
  });
  const server = createServer((request, response) => {
    requests.push(seen(request));
    handler({ request, response });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (request, socket) => {
    const key = String(request.headers['sec-websocket-key']);
    const accept = createHash('sha1')
      .update(key + WEBSOCKET_GUID)
      .digest('base64');

    upgrades.push(seen(request));
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        'Sec-WebSocket-Protocol: vite-hmr',
        '',
        '',
      ].join('\r\n'),
    );
    socket.on('data', (bytes: Buffer) => socket.write(bytes));
    // An http server leaves an upgraded socket half open: a WebSocket server closes its own side.
    socket.on('end', () => socket.end());
    socket.on('error', () => undefined);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const port = (server.address() as AddressInfo).port;

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    upgrades,
    /** Replaces the answer to every request from now on. */
    handle: (next: DevHandler) => {
      handler = next;
    },
    /** How many hot-update sockets are open to it right now. */
    openSockets: () => sockets.size,
    close: async () => {
      // An upgraded connection no longer belongs to the server, so `closeAllConnections` misses it.
      for (const socket of sockets) socket.destroy();

      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
