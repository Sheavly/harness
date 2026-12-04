import { afterEach, describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { maxEventLoopDelayMs } from '../../testing/event-loop.fake.js';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { inlineWorker, testPool } from '../../testing/pdf-pool.fake.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';

const bytes = new Uint8Array(buildTestPdf({ pages: ['Hello world'] }));
const never = new AbortController().signal;
const pools: PdfWorkerPool[] = [];

function track(pool: PdfWorkerPool): PdfWorkerPool {
  pools.push(pool);

  return pool;
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

describe('a parse in the pool', () => {
  it('reads a real PDF in a worker and leaves none behind', async () => {
    const pool = track(testPool());

    expect(await pool.run({ bytes, signal: never })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['Hello world'],
    });
    expect(pool.liveWorkers).toBe(0);
  });

  it('keeps the caller’s bytes whole: they are copied to the worker, not transferred', async () => {
    const pool = track(testPool());

    await pool.run({ bytes, signal: never });

    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it.each([
    ['never answers', 'setInterval(() => {}, 1000);'],
    ['spins on the CPU', 'while (true) {}'],
  ])(
    'is stopped at the deadline when the worker %s, and the event loop stays free',
    async (_how, source) => {
      const pool = track(testPool({ deadlineMs: 300, workerUrl: inlineWorker(source) }));
      const parse = pool.run({ bytes, signal: never });
      const stall = await maxEventLoopDelayMs(parse);

      expect(await parse).toEqual({ status: 'timeout' });
      // The worker spins on its own thread: this one's loop is never held for anything like a second.
      expect(stall).toBeLessThan(1000);
      expect(pool.liveWorkers).toBe(0);
    },
  );

  it('is stopped by the heap limit when the worker fills memory, not the server', async () => {
    const pool = track(
      testPool({
        resourceLimits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 4, stackSizeMb: 1 },
        workerUrl: inlineWorker(
          'const held = []; while (true) held.push(new Array(100000).fill(1));',
        ),
      }),
    );

    expect(await pool.run({ bytes, signal: never })).toEqual({ status: 'memory' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('terminates the worker when the signal aborts mid-parse, and rejects with the reason', async () => {
    const pool = track(testPool({ workerUrl: inlineWorker('while (true) {}') }));
    const controller = new AbortController();
    const parse = pool.run({ bytes, signal: controller.signal });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pool.liveWorkers).toBe(1);
    controller.abort(new Error('the call ended'));

    await expect(parse).rejects.toThrow('the call ended');
    expect(pool.liveWorkers).toBe(0);
  });

  it('starts no worker for a signal that is already aborted', async () => {
    const pool = track(testPool());

    await expect(
      pool.run({ bytes, signal: AbortSignal.abort(new Error('early')) }),
    ).rejects.toThrow('early');
    expect(pool.liveWorkers).toBe(0);
  });

  it('gives the worker no environment variable of the server', async () => {
    const pool = track(
      testPool({
        workerUrl: inlineWorker(
          "import { parentPort } from 'node:worker_threads';" +
            "parentPort.postMessage({ status: 'ok', totalPages: 1, pages: [String(Object.keys(process.env).length)] });",
        ),
      }),
    );

    expect(await pool.run({ bytes, signal: never })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['0'],
    });
  });
});

describe('what a worker says is checked', () => {
  const cases: [string, string][] = [
    ['an answer that is not one', "postMessage({ status: 'pwned' })"],
    ['a page that is not text', "postMessage({ status: 'ok', totalPages: 1, pages: [{}] })"],
    [
      'more pages than were asked for',
      "postMessage({ status: 'ok', totalPages: 999, pages: new Array(999).fill('') })",
    ],
    ['a negative page count', "postMessage({ status: 'ok', totalPages: -1, pages: [] })"],
    ['no page at all', "postMessage({ status: 'ok', totalPages: 0, pages: [] })"],
    [
      'a page count that is not whole',
      "postMessage({ status: 'ok', totalPages: 1.5, pages: ['a'] })",
    ],
    [
      'fewer pages claimed than sent',
      "postMessage({ status: 'ok', totalPages: 1, pages: ['a', 'b'] })",
    ],
    [
      'a page longer than the cap',
      "postMessage({ status: 'ok', totalPages: 1, pages: ['x'.repeat(101)] })",
    ],
    [
      'pages that together pass the cap',
      "postMessage({ status: 'ok', totalPages: 3, pages: ['x'.repeat(60), 'x'.repeat(60)] })",
    ],
    ['a message that is not an object', "postMessage('text')"],
    ['an error thrown', "throw new Error('/secret/path')"],
    ['an exit without an answer', 'process.exit(0)'],
  ];

  // Not a verdict on the file, so `failed` (never kept), not `unreadable`. The cap is 100 characters.
  it.each(cases)('is failed for %s', async (_name, body) => {
    const pool = track(
      testPool({
        limits: { maxPages: 200, maxChars: 100, maxImagePixels: 1000 },
        workerUrl: inlineWorker(
          `import { parentPort } from 'node:worker_threads';const postMessage = (m) => parentPort.postMessage(m);${body}`,
        ),
      }),
    );

    expect(await pool.run({ bytes, signal: never })).toEqual({ status: 'failed' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('takes the parser’s own verdicts as they are', async () => {
    for (const status of ['encrypted', 'unreadable']) {
      const pool = track(
        testPool({
          workerUrl: inlineWorker(
            `import { parentPort } from 'node:worker_threads';parentPort.postMessage({ status: '${status}' });`,
          ),
        }),
      );

      expect(await pool.run({ bytes, signal: never })).toEqual({ status });
    }
  });

  it('takes an answer that is followed by an exit as the answer', async () => {
    const pool = track(
      testPool({
        workerUrl: inlineWorker(
          "import { parentPort } from 'node:worker_threads';" +
            "parentPort.postMessage({ status: 'ok', totalPages: 1, pages: ['hi'] });process.exit(0);",
        ),
      }),
    );

    expect(await pool.run({ bytes, signal: never })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['hi'],
    });
  });
});

describe('the pool’s bounds', () => {
  const slow = inlineWorker(
    "import { parentPort } from 'node:worker_threads';" +
      "setTimeout(() => parentPort.postMessage({ status: 'unreadable' }), 150);",
  );

  it('never has more than its workers alive, and serves the rest in order', async () => {
    const pool = track(testPool({ maxWorkers: 2, maxQueued: 8, workerUrl: slow }));
    const finished: number[] = [];
    let most = 0;
    const timer = setInterval(() => {
      most = Math.max(most, pool.liveWorkers);
    }, 5);
    const runs = Array.from({ length: 6 }, (_unused, index) =>
      pool.run({ bytes, signal: never }).then(() => finished.push(index)),
    );

    await Promise.all(runs).finally(() => clearInterval(timer));

    expect(most).toBe(2);
    // Two at a time, first come first served: two that run together may end in either order.
    expect(finished.slice(0, 2).toSorted()).toEqual([0, 1]);
    expect(finished.slice(2, 4).toSorted()).toEqual([2, 3]);
    expect(finished.slice(4).toSorted()).toEqual([4, 5]);
    expect(pool.liveWorkers).toBe(0);
  });

  it('refuses a parse when the queue is full, as unavailable, without starting a worker', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 1, workerUrl: slow }));
    const first = pool.run({ bytes, signal: never });
    const second = pool.run({ bytes, signal: never });
    const refused = await pool
      .run({ bytes, signal: never })
      .catch((caughtError: unknown) => caughtError);

    expect(refused).toBeInstanceOf(AttachmentError);
    expect(refused).toMatchObject({ reason: 'unavailable' });
    expect(pool.liveWorkers).toBe(1);
    await Promise.all([first, second]);
  });

  it('drops a waiting parse whose signal aborts, and the next one still runs', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 2, workerUrl: slow }));
    const controller = new AbortController();
    const first = pool.run({ bytes, signal: never });
    const waiting = pool.run({ bytes, signal: controller.signal });
    const third = pool.run({ bytes, signal: never });

    controller.abort(new Error('gone'));

    await expect(waiting).rejects.toThrow('gone');
    expect(await first).toEqual({ status: 'unreadable' });
    expect(await third).toEqual({ status: 'unreadable' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('stops every worker and refuses later parses once closed', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 2, workerUrl: slow }));
    const running = pool.run({ bytes, signal: never });
    const waiting = pool.run({ bytes, signal: never }).catch((caughtError: unknown) => caughtError);

    await new Promise((resolve) => setTimeout(resolve, 30));
    await pool.close();

    expect(await running).toEqual({ status: 'failed' });
    expect(await waiting).toBeInstanceOf(AttachmentError);
    expect(pool.liveWorkers).toBe(0);
    await expect(pool.run({ bytes, signal: never })).rejects.toBeInstanceOf(AttachmentError);
  });
});
