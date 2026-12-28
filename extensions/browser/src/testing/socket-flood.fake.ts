import { spawn } from 'node:child_process';
import type { SocketFlood } from './testing.types.js';

/**
 * What the other process runs: `sockets` connections to the port, each opened again the moment it
 * closes. With `asks` set they send a request at once (which a proxy refuses and closes), else
 * they say nothing and wait to be dropped.
 */
const FLOOD_SCRIPT = `
const net = require('node:net');
const [port, count, asks] = process.argv.slice(1).map(Number);
const open = () => {
  const socket = net.connect(port, '127.0.0.1');

  socket.on('error', () => undefined);
  socket.on('connect', () => { if (asks) socket.write('GET http://127.0.0.1:1/ HTTP/1.1\\r\\nhost: 127.0.0.1:1\\r\\n\\r\\n'); });
  socket.on('close', () => setImmediate(open));
};

for (let each = 0; each < count; each += 1) { open(); }
`;

/**
 * `processes` other processes on this machine, each holding `sockets` connections to `port` open
 * and opening each again as soon as it is closed, as processes that mean to take the places of a
 * proxy's real clients would. They are processes of their own, so they do not share an event loop
 * with the test.
 */
export function startSocketFlood(params: {
  port: number;
  sockets: number;
  processes: number;
  asks: boolean;
}): SocketFlood {
  const children = Array.from({ length: params.processes }, () =>
    spawn(
      process.execPath,
      ['-e', FLOOD_SCRIPT, String(params.port), String(params.sockets), params.asks ? '1' : '0'],
      { stdio: 'ignore' },
    ),
  );

  return {
    stop: async () => {
      await Promise.all(
        children.map(
          (child) =>
            new Promise<void>((resolve) => {
              if (child.exitCode !== null || child.signalCode !== null) {
                resolve();

                return;
              }

              child.once('exit', () => resolve());
              child.kill('SIGKILL');
            }),
        ),
      );
    },
  };
}
