import dgram from 'node:dgram';
import net from 'node:net';
import type { DecoySockets } from './testing.types.js';

/**
 * A UDP socket and a TCP server on the same loopback port, counting what reaches them: a page that
 * is told to use them as a STUN or TURN server (`stun:`, `turn:` over UDP or TCP, `turns:`) would
 * be heard here if it sent anything, however it went around the requests the extension serves.
 */
export async function startDecoySockets(): Promise<DecoySockets> {
  let packets = 0;
  let connections = 0;
  const udp = dgram.createSocket('udp4');
  const tcp = net.createServer((socket) => {
    connections += 1;
    socket.on('error', () => undefined);
    socket.destroy();
  });

  udp.on('message', () => {
    packets += 1;
  });
  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));

  const { port } = udp.address();

  await new Promise<void>((resolve) => tcp.listen(port, '127.0.0.1', resolve));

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
