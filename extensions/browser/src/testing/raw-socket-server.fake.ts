import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import type { RawSocketServer } from './testing.types.js';

/** The frame header of a binary message of `length` bytes, from a server, so unmasked. */
function binaryHeader(length: number): Buffer {
  const head = Buffer.alloc(10);

  head[0] = 0x82;
  head[1] = 127;
  head.writeBigUInt64BE(BigInt(length), 2);

  return head;
}

/**
 * A WebSocket server written by hand, which says nothing the browser or the relay could rely on:
 * it takes the handshake, never answers a frame (a close included) and never closes a connection
 * itself. When asked to it pushes `pushBytes` to each connection in messages of `messageBytes`, as
 * fast as the other end takes them, and counts the bytes written in all. `alive` is how many connections it still holds
 * open, which is what a relay that leaves a connection behind leaves.
 */
export async function startRawSocketServer(
  options: { pushBytes?: number; messageBytes?: number } = {},
): Promise<RawSocketServer> {
  const messageBytes = options.messageBytes ?? 1024 * 1024 - 1024;
  const pushBytes = options.pushBytes ?? 0;
  const server = createServer();
  const open = new Set<Socket>();
  const state = { pushed: 0, connections: 0 };

  server.on('upgrade', (request, socket: Socket) => {
    const accept = createHash('sha1')
      .update(`${request.headers['sec-websocket-key'] ?? ''}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    state.connections += 1;
    open.add(socket);
    // It answers no frame, but a connection its client has ended is closed here too, as any
    // server process does at the end of a stream: what is left open is what the client left open.
    socket.on('end', () => {
      open.delete(socket);
      socket.destroy();
    });
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => undefined);
    // What the client sends is read and dropped, so that its end of the connection is seen.
    socket.resume();
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    const message = Buffer.concat([binaryHeader(messageBytes), Buffer.alloc(messageBytes, 'x')]);
    let sent = 0;
    const push = () => {
      while (sent < pushBytes && !socket.destroyed) {
        sent += messageBytes;
        state.pushed += messageBytes;

        if (!socket.write(message)) {
          socket.once('drain', push);

          return;
        }
      }
    };

    push();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

  return {
    port: (server.address() as { port: number }).port,
    alive: () => open.size,
    connections: () => state.connections,
    pushed: () => state.pushed,
    close: async () => {
      for (const socket of open) {
        socket.destroy();
      }

      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
