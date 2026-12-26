import dgram from 'node:dgram';
import net from 'node:net';
import type { DecoySockets } from './testing.types.js';

/** How often a UDP port that another server already holds over TCP is given up and another is tried. */
const PORT_ATTEMPTS = 20;

/** Starts the TCP server on `port`, or says it could not (that the port was taken). */
function listenOn(tcp: net.Server, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    tcp.once('error', () => resolve(false));
    tcp.listen(port, '127.0.0.1', () => resolve(true));
  });
}

/**
 * A UDP socket and a TCP server on the same loopback port, counting what reaches them: a page that
 * is told to use them as a STUN or TURN server (`stun:`, `turn:` over UDP or TCP, `turns:`) would
 * be heard here if it sent anything, however it went around the requests the extension serves.
 * A port free for UDP may be taken for TCP by a server of another test, so another is tried.
 */
export async function startDecoySockets(): Promise<DecoySockets> {
  let packets = 0;
  let connections = 0;
  const tcp = net.createServer((socket) => {
    connections += 1;
    socket.on('error', () => undefined);
    socket.destroy();
  });

  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const udp = dgram.createSocket('udp4');

    udp.on('message', () => {
      packets += 1;
    });
    await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));

    const { port } = udp.address();

    if (await listenOn(tcp, port)) {
      return {
        port,
        udpPackets: () => packets,
        tcpConnections: () => connections,
        close: async () => {
          udp.close();
          await new Promise<void>((resolve) => tcp.close(() => resolve()));
        },
      };
    }

    udp.close();
  }

  throw new Error('No port was free for both UDP and TCP.');
}
