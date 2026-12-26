import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { startSocketFlood } from '../../testing/socket-flood.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import type { SocketFlood } from '../../testing/testing.types.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FLOOD_SOCKETS = 300;
/** The rounds of requests the page makes, each wider than the connections the browser has idle. */
const ROUNDS = [24, 32, 24];
const REQUESTS = ROUNDS.reduce((sum, size) => sum + size, 0);

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'the proxy of the browser while another process floods it with connections',
    executable,
  }),
  () => {
    let flood: SocketFlood | undefined;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 60_000, requestTimeoutMs: 8000 },
      routes: () => ({
        // The server answers after a moment, so a round of requests needs a connection each.
        '/hold': (_request, response) => {
          setTimeout(() => response.end('held'), 300);
        },
        // A page that makes its rounds of requests and says how many were answered.
        '/page': html(
          () => `<script>
            (async () => {
              let ok = 0;
              let failed = 0;
              for (const size of ${JSON.stringify(ROUNDS)}) {
                const results = await Promise.allSettled(
                  Array.from({ length: size }, (_, index) =>
                    fetch('/hold?round=' + size + '&n=' + index).then((answer) => answer.text()),
                  ),
                );
                for (const result of results) {
                  if (result.status === 'fulfilled' && result.value === 'held') { ok += 1; } else { failed += 1; }
                }
                document.title = 'ok ' + ok + ' failed ' + failed;
                await new Promise((resolve) => setTimeout(resolve, 6000));
              }
              document.title = 'done ' + ok + ' ' + failed;
            })();
          </script>`,
        ),
      }),
    });

    afterEach(async () => {
      await flood?.stop();
      flood = undefined;
    });

    async function proxyPort(): Promise<number> {
      const command = await readFile(`/proc/${world.browser.processId}/cmdline`, 'utf8');

      return Number(/--proxy-server=http:\/\/127\.0\.0\.1:(\d+)/u.exec(command)?.[1]);
    }

    /** Runs the page's rounds of requests, with the flood going, and says how many were answered. */
    async function answeredDuringFlood(params: {
      asks: boolean;
      processes: number;
    }): Promise<number> {
      flood = startSocketFlood({
        port: await proxyPort(),
        sockets: FLOOD_SOCKETS,
        processes: params.processes,
        asks: params.asks,
      });
      await pause(500);
      await world.page.goto({ url: world.server.localUrl('/page'), signal: never });

      for (let waited = 0; waited < 100; waited += 1) {
        const { title } = await world.page.location();

        if (title.startsWith('done')) {
          return Number(title.split(' ')[1]);
        }

        await pause(500);
      }

      return -1;
    }

    it.each([
      ['300 sockets of one process say nothing', { asks: false, processes: 1 }],
      ['300 sockets of one process send a request that is refused', { asks: true, processes: 1 }],
      [
        '900 sockets of three processes send a request that is refused',
        { asks: true, processes: 3 },
      ],
    ])(
      'still answers every request of the browser, on new connections, when %s',
      async (_name, flooding) => {
        expect(await answeredDuringFlood(flooding)).toBe(REQUESTS);
      },
      90_000,
    );
  },
);
