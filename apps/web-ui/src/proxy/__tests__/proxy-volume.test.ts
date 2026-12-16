import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProxyFixture } from '../../testing/proxy-fixture.fake.js';

const MEBIBYTE = 1024 * 1024;
const TOTAL_BYTES = 300 * MEBIBYTE;
const CHUNK_BYTES = 64 * 1024;

let fixture: Awaited<ReturnType<typeof startProxyFixture>>;

beforeAll(async () => {
  fixture = await startProxyFixture();
});

afterAll(async () => {
  await fixture.close();
});

// 300 MiB through the whole proxy, scanner included, to a reader that now and then stops reading:
// the backend must be held back by it (backpressure), and no hop may collect the answer.
describe('a 300 MiB answer through the proxy', () => {
  it('keeps memory flat and holds the backend back while the page reads slowly', async () => {
    let produced = 0;
    const sendAll = async (response: ServerResponse) => {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });

      const chunk = Buffer.alloc(CHUNK_BYTES, 0x2e);

      while (produced < TOTAL_BYTES && !response.destroyed) {
        produced += CHUNK_BYTES;

        // Written as fast as the proxy takes it, and no faster.
        if (!response.write(chunk)) await once(response, 'drain');
      }

      response.end();
    };

    fixture.backend.handle(({ response }) => {
      void sendAll(response);
    });

    const open = fixture.open({
      method: 'GET',
      target: '/api/conversations/c1/attachments/a1',
      extra: ['Content-Length', '0'],
    });
    let consumed = 0;
    let widestGap = 0;
    let rssPeak = 0;
    const rssStart = process.memoryUsage().rss;

    open.request.end();

    const response = await open.response;

    expect(response.statusCode).toBe(200);

    for await (const chunk of response as AsyncIterable<Buffer>) {
      consumed += chunk.length;
      widestGap = Math.max(widestGap, produced - consumed);
      rssPeak = Math.max(rssPeak, process.memoryUsage().rss);

      // A page that stops reading for a moment, every 32 MiB.
      if (consumed % (32 * MEBIBYTE) < CHUNK_BYTES) await sleep(40);
    }

    expect(consumed).toBe(TOTAL_BYTES);
    // The socket buffers of three hops hold some megabytes, never a 300 MiB answer.
    expect(widestGap).toBeLessThan(64 * MEBIBYTE);
    // RSS also counts garbage not yet collected (about 130 MiB here); a hop that held the answer
    // would add the whole 300 MiB on top, which the gap above shows far more tightly.
    expect(rssPeak - rssStart).toBeLessThan(260 * MEBIBYTE);
  }, 180_000);
});
