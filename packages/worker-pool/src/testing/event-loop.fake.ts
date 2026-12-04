import { monitorEventLoopDelay } from 'node:perf_hooks';

/**
 * The longest delay of this thread's event loop, in ms, while `work` runs (a timer that fires 10 ms
 * late is 10 ms of delay on top of the resolution). It measures a stall by the loop itself, so a
 * loaded machine that slows everything shows a small number where a wall-clock bound would fail.
 */
export async function maxEventLoopDelayMs(work: Promise<unknown>): Promise<number> {
  const histogram = monitorEventLoopDelay({ resolution: 10 });

  histogram.enable();

  try {
    await work;
  } finally {
    histogram.disable();
  }

  return histogram.max / 1e6;
}
