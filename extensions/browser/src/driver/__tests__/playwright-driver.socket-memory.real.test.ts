import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinnedNetwork } from '../pinned-network.helper.js';
import { never, pause } from '../../testing/pause.fake.js';
import {
  findSystemBrowser,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { startRawSocketServer } from '../../testing/raw-socket-server.fake.js';
import type { RawSocketServer } from '../../testing/testing.types.js';

const executable = await findSystemBrowser();
const hostMegabytes = () => Math.round(process.memoryUsage().rss / 1e6);
const GIGABYTE = 1024 * 1024 * 1024;
/** What host memory may grow by while a gigabyte is pushed at a page: the batches in flight, and what collecting them leaves. */
const MOST_GROWTH_MB = 320;
/**
 * Measured right after the gigabyte case, while host memory is still settling, so it swings by tens
 * of megabytes (57 seen on a loaded machine). Without backpressure it passes RUNAWAY_GROWTH_MB.
 */
const MOST_STALLED_GROWTH_MB = 150;
/** Past this the test stops: memory is running away, which the bounds above would only say after. */
const RUNAWAY_GROWTH_MB = 1200;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a server that pushes a gigabyte at a page', executable }),
  () => {
    let server: RawSocketServer;
    const world = useRealBrowser({
      executable: executable!,
      network: pinnedNetwork(),
      limits: { actionTimeoutMs: 60_000, requestTimeoutMs: 8000 },
      routes: () => ({
        // A page that takes every message and says how much it has had.
        '/reads': (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end(`<script>
            let received = 0;
            const socket = new WebSocket('ws://127.0.0.1:${server.port}/x');
            socket.binaryType = 'arraybuffer';
            socket.onmessage = (event) => { received += event.data.byteLength; document.title = 'got ' + Math.round(received / 1e6); };
            socket.onclose = () => { document.title = 'closed ' + Math.round(received / 1e6); };
          </script>`);
        },
        // A page that opens the socket and then does nothing else for twenty seconds.
        '/stalls': (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end(`<script>
            const socket = new WebSocket('ws://127.0.0.1:${server.port}/x');
            socket.onopen = () => setTimeout(() => { const end = Date.now() + 20000; while (Date.now() < end) {} }, 100);
          </script>`);
        },
      }),
    });

    beforeAll(async () => {
      server = await startRawSocketServer({ pushBytes: GIGABYTE });
    });

    afterAll(async () => {
      await server.close();
    });

    /** Samples host memory while `run` goes on, and says how far it rose above where it began. */
    async function growthDuring(run: () => Promise<void>): Promise<number> {
      const before = hostMegabytes();
      let peak = before;
      let sampler: NodeJS.Timeout | undefined;
      // Memory that runs away ends the test at once, before the process is out of it.
      const ranAway = new Promise<'ran away'>((resolve) => {
        sampler = setInterval(() => {
          peak = Math.max(peak, hostMegabytes());

          if (peak - before > RUNAWAY_GROWTH_MB) {
            resolve('ran away');
          }
        }, 50);
      });

      try {
        const outcome = await Promise.race([run(), ranAway]);

        if (outcome === 'ran away') {
          expect.fail(`host memory rose by ${peak - before} MB and was still rising`);
        }
      } finally {
        clearInterval(sampler);
      }

      return peak - before;
    }

    /** The megabytes a page that reads says it has had (its title is `got N` or `closed N`), or 0. */
    async function megabytesRead(): Promise<number> {
      return Number(/\d+/u.exec((await world.page.location()).title)?.[0] ?? 0);
    }

    it('delivers the whole gigabyte to a page that reads it, with host memory bounded', async () => {
      const growth = await growthDuring(async () => {
        await world.page.goto({ url: world.server.localUrl('/reads'), signal: never });

        for (
          let waited = 0;
          waited < 150 * 5 && (await megabytesRead()) < GIGABYTE / 1e6;
          waited += 1
        ) {
          await pause(200);
        }
      });

      expect(await megabytesRead()).toBeGreaterThanOrEqual(Math.floor(GIGABYTE / 1e6));
      expect(growth).toBeLessThan(MOST_GROWTH_MB);
    }, 180_000);

    it('closes the socket of a page that stops taking what is sent, with host memory bounded', async () => {
      const connectionsBefore = server.connections();
      const pushedBefore = server.pushed();
      const growth = await growthDuring(async () => {
        await world.page.goto({ url: world.server.localUrl('/stalls'), signal: never });
        // The page stalls for twenty seconds; the socket is closed after the time a batch may take.
        await pause(16_000);
      });

      expect(server.connections()).toBe(connectionsBefore + 1);
      expect(server.alive()).toBe(0);
      // Held back at a batch, then closed: nowhere near what was there to push.
      expect(server.pushed() - pushedBefore).toBeLessThan(GIGABYTE / 8);
      expect(growth).toBeLessThan(MOST_STALLED_GROWTH_MB);
    }, 60_000);
  },
);
