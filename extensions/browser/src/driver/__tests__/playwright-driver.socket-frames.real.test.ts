import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinnedNetwork } from '../pinned-network.helper.js';
import type { RawSocketServer } from '../../testing/testing.types.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { startRawSocketServer } from '../../testing/raw-socket-server.fake.js';
import { never, pause } from '../../testing/pause.fake.js';

const executable = await findSystemBrowser();
const MEGABYTE = 1024 * 1024;
const PUSHED_MB = 30;

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'a socket of a page whose iframe keeps reloading while the server pushes data',
    executable,
  }),
  () => {
    let server: RawSocketServer;
    const world = useRealBrowser({
      executable: executable!,
      network: pinnedNetwork(),
      limits: { actionTimeoutMs: 30_000, requestTimeoutMs: 6000 },
      routes: () => ({
        '/page': html(
          () => `<iframe src="/reloading"></iframe><script>
            let received = 0;
            const socket = new WebSocket('ws://127.0.0.1:${server.port}/x');
            socket.binaryType = 'arraybuffer';
            socket.onmessage = (event) => { received += event.data.byteLength; document.title = 'got ' + Math.round(received / 1e6); };
            socket.onclose = () => { document.title = 'closed ' + Math.round(received / 1e6); };
          </script>`,
        ),
        // A frame that reloads itself every 60 ms: its execution context is gone again and again.
        '/reloading': html(() => `<script>setTimeout(() => location.reload(), 60);</script>`),
      }),
    });

    beforeAll(async () => {
      server = await startRawSocketServer({ pushBytes: PUSHED_MB * MEGABYTE });
    });

    afterAll(async () => {
      await server.close();
    });

    it('keeps its socket and takes everything that is pushed', async () => {
      await world.page.goto({ url: world.server.localUrl('/page'), signal: never });

      let title = '';

      for (let waited = 0; waited < 300; waited += 1) {
        title = (await world.page.location()).title;

        if (title.startsWith('closed') || Number(/\d+/u.exec(title)?.[0] ?? 0) >= PUSHED_MB) {
          break;
        }

        await pause(200);
      }

      expect(title.startsWith('got')).toBe(true);
      expect(Number(/\d+/u.exec(title)?.[0])).toBeGreaterThanOrEqual(PUSHED_MB);
    }, 90_000);
  },
);
