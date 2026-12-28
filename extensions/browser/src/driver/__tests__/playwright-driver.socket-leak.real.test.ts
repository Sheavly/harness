import { readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { never, pause } from '../../testing/pause.fake.js';
import { startRawSocketServer } from '../../testing/raw-socket-server.fake.js';
import {
  findSystemBrowser,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import type { RawSocketServer } from '../../testing/testing.types.js';
import { pinnedNetwork } from '../pinned-network.helper.js';

const executable = await findSystemBrowser();
const CYCLES = 200;
const openFiles = () => readdirSync('/proc/self/fd').length;

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'sockets to a server that never answers a close, opened and closed over and over',
    executable,
  }),
  () =>
    describe.each([
      ['the network the fixture gives a browser', undefined],
      ['the network of the extension', pinnedNetwork()],
    ])('on %s', (_name, network) => {
      let server: RawSocketServer;
      const world = useRealBrowser({
        executable: executable!,
        ...(network !== undefined && { network }),
        limits: { actionTimeoutMs: 20_000, requestTimeoutMs: 8000 },
        routes: () => ({
          // One socket at a time, closed by the page as soon as it opens, CYCLES times.
          '/cycles': (_request, response) => {
            response.writeHead(200, { 'content-type': 'text/html' });
            response.end(`<script>
            let cycles = 0;
            const next = () => {
              if (cycles >= ${CYCLES}) { document.title = 'done'; return; }
              cycles += 1;
              const socket = new WebSocket('ws://127.0.0.1:${server.port}/c' + cycles);
              socket.onopen = () => socket.close();
              socket.onclose = () => setTimeout(next, 60);
            };
            next();
          </script>`);
          },
          // Sockets opened and kept, for the browser to be closed with them open.
          '/hold': (_request, response) => {
            response.writeHead(200, { 'content-type': 'text/html' });
            response.end(`<script>
            for (let each = 0; each < 10; each += 1) { new WebSocket('ws://127.0.0.1:${server.port}/h' + each); }
          </script>`);
          },
        }),
      });

      beforeAll(async () => {
        server = await startRawSocketServer();
      });

      afterAll(async () => {
        await server.close();
      });

      async function titleIs(title: string, seconds: number): Promise<void> {
        for (let waited = 0; waited < seconds * 5; waited += 1) {
          if ((await world.page.location()).title === title) {
            return;
          }

          await pause(200);
        }
      }

      it('leaves no connection open, and no file, after the page has closed every socket it opened', async () => {
        const filesBefore = openFiles();

        await world.page.goto({ url: world.server.localUrl('/cycles'), signal: never });
        await titleIs('done', 120);
        await pause(2500);

        expect(server.connections()).toBeGreaterThan(CYCLES / 2);
        expect(server.alive()).toBe(0);
        expect(openFiles() - filesBefore).toBeLessThan(10);
      }, 150_000);

      it('leaves no connection open when the browser is closed with sockets open', async () => {
        await world.page.goto({ url: world.server.localUrl('/hold'), signal: never });
        await pause(1500);

        expect(server.alive()).toBeGreaterThan(0);

        await world.browser.close({ graceMs: 3000 });
        await pause(500);

        expect(server.alive()).toBe(0);
      }, 30_000);
    }),
);
