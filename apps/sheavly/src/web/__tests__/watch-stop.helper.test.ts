import { describe, expect, it } from 'vitest';
import { watchStop } from '../watch-stop.helper.js';

/** Whether `promise` has settled, without waiting for it: a promise that never settles stays false. */
async function settled(promise: Promise<void>): Promise<boolean> {
  // The false answer comes a macrotask later, so every reaction already queued has run first.
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
  ]);
}

describe('watchStop', () => {
  it('settles on SIGINT, SIGTERM and SIGHUP, says so, and does nothing before', async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      const watch = watchStop();

      expect(await settled(watch.stopped), signal).toBe(false);
      expect(watch.requested(), signal).toBe(false);

      process.emit(signal);

      expect(await settled(watch.stopped), signal).toBe(true);
      expect(watch.requested(), signal).toBe(true);
      watch.release();
    }
  });

  it('leaves no handler behind once released, so a second Ctrl+C meets the default one', () => {
    const counts = () => ({
      interrupt: process.listenerCount('SIGINT'),
      term: process.listenerCount('SIGTERM'),
      hangup: process.listenerCount('SIGHUP'),
    });
    const before = counts();
    const watch = watchStop();

    expect(counts()).toEqual({
      interrupt: before.interrupt + 1,
      term: before.term + 1,
      hangup: before.hangup + 1,
    });

    watch.release();

    expect(counts()).toEqual(before);
  });

  it('listens for the first signal only: the handler removes itself as it fires', () => {
    const before = process.listenerCount('SIGINT');
    const watch = watchStop();

    process.emit('SIGINT');

    expect(process.listenerCount('SIGINT')).toBe(before);
    watch.release();
  });
});
