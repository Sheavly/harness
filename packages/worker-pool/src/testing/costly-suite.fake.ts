import { describe, expect, it } from 'vitest';
import { maxEventLoopDelayMs } from './event-loop.fake.js';
import type { FormatUnderTest } from './format-suite.types.js';
import { useTrackedPools } from './tracked-pools.fake.js';
import { testWorkerPool } from './worker-pool.fake.js';

/**
 * A document of a format that is cheap to send and costly to read, through the shared pool: an
 * abort in the middle terminates the worker at once and none is left, and a deadline ends the read
 * with the event loop free the whole time.
 */
export function describeCostlyReads(format: FormatUnderTest): void {
  const track = useTrackedPools();

  describe(`a ${format.label} built to cost a great deal to read`, () => {
    it('is ended by an abort mid-read: the worker is terminated at once, none is left', async () => {
      const pool = track(testWorkerPool());
      const controller = new AbortController();
      const settled = format
        .runJob({ pool, bytes: format.costly(), signal: controller.signal })
        .catch((caughtError: unknown) => caughtError);

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(pool.liveWorkers).toBe(1);

      const aborted = performance.now();

      controller.abort(new Error('the call ended'));

      expect(await settled).toMatchObject({ message: 'the call ended' });
      expect(performance.now() - aborted).toBeLessThan(5000);
      expect(pool.liveWorkers).toBe(0);
    }, 60_000);

    it('is stopped at the deadline, the event loop free and no worker left', async () => {
      const pool = track(testWorkerPool());
      const started = performance.now();
      const reading = format.runJob({ pool, bytes: format.costly(), deadlineMs: 150 });
      // The loop's own delay, not the wall clock: a loaded machine slows both threads, a held loop
      // would show seconds.
      const stall = await maxEventLoopDelayMs(reading);

      expect(await reading).toEqual({ status: 'timeout' });
      // Generous: the point is that it ends, not how fast.
      expect(performance.now() - started).toBeLessThan(10_000);
      expect(stall).toBeLessThan(1000);
      expect(pool.liveWorkers).toBe(0);
    }, 60_000);
  });
}
