import { getEventListeners } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { AnswerError, RefusedError, StreamLostError } from '../../errors/client.errors.js';
import type { ReconnectProgress } from '../client.types.js';
import { RECONNECT_MAX_MS } from '../reconnect.constants.js';
import { backoffAfter, stopFailing, waitFor } from '../reconnect.helper.js';

const DOWN = new TypeError('fetch failed');
const HOUR_MS = 3_600_000;

const fresh = (): ReconnectProgress => ({ failures: 0, failingSince: undefined });

/** The waits `count` failed attempts in a row are told to make, for a policy with no budget to speak of. */
function waitsAfter(params: { count: number; progress?: ReconnectProgress; attempts?: number }) {
  const progress = params.progress ?? fresh();

  return Array.from({ length: params.count }, () =>
    backoffAfter({ error: DOWN, progress, attempts: params.attempts, budgetMs: HOUR_MS }),
  );
}

describe('backoffAfter', () => {
  it('doubles the wait from the first attempt up to a cap, and gives up with a typed lost error after the attempts it may make', () => {
    const progress = fresh();

    expect(waitsAfter({ count: 7, progress, attempts: 7 })).toEqual([
      250,
      500,
      1000,
      2000,
      4000,
      RECONNECT_MAX_MS,
      RECONNECT_MAX_MS,
    ]);

    const lost = (() => {
      try {
        return backoffAfter({ error: DOWN, progress, attempts: 7, budgetMs: HOUR_MS });
      } catch (caughtError) {
        return caughtError;
      }
    })();

    expect(lost).toBeInstanceOf(StreamLostError);
    expect(lost).toMatchObject({ attempts: 7, cause: DOWN });
  });

  it('keeps going for as long as the budget lasts, however many attempts that takes', () => {
    const waits = waitsAfter({ count: 200 });

    expect(waits).toHaveLength(200);
    expect(waits.at(-1)).toBe(RECONNECT_MAX_MS);
  });

  it('gives up once the attempts have failed for the whole budget, saying how many it made', () => {
    const progress = fresh();
    // Every attempt costs 4 s of time awake; a budget of 10 s is spent at the third failure.
    let clock = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 4000));

    try {
      const attempt = () =>
        backoffAfter({ error: DOWN, progress, attempts: undefined, budgetMs: 10_000 });

      attempt();
      attempt();

      expect(attempt).toThrow(StreamLostError);
      expect(progress.failures).toBe(3);
    } finally {
      spy.mockRestore();
    }
  });

  it('counts only attempts in a row: a run that ended starts the count again', () => {
    const progress = fresh();

    expect(waitsAfter({ count: 2, progress, attempts: 2 })).toEqual([250, 500]);
    stopFailing(progress);

    // Without the reset the next failure would be the first past `attempts`, and give up.
    expect(waitsAfter({ count: 2, progress, attempts: 2 })).toEqual([250, 500]);
  });

  it('does not retry a refusal, or an answer off the contract: asking again gets the same answer', () => {
    const refused = new RefusedError({ status: 422, code: 'cursor_out_of_range', message: 'gone' });
    const offContract = new AnswerError({ route: 'streamChannels', cause: 'not the contract' });

    for (const error of [refused, offContract]) {
      expect(() =>
        backoffAfter({ error, progress: fresh(), attempts: undefined, budgetMs: HOUR_MS }),
      ).toThrow(error);
    }
  });

  it('retries a backend that failed (5xx), and one that serves as many subscriptions as it may (429)', () => {
    for (const status of [503, 429]) {
      const error = new RefusedError({ status, code: undefined, message: 'try later' });

      expect(
        backoffAfter({ error, progress: fresh(), attempts: undefined, budgetMs: HOUR_MS }),
      ).toBe(250);
    }
  });
});

describe('waitFor', () => {
  it('leaves no abort listener on the signal for each wait it made, however many', async () => {
    const controller = new AbortController();

    vi.useFakeTimers();

    try {
      const waiting = (async () => {
        for (let wait = 0; wait < 30; wait += 1) {
          await waitFor({ ms: 250, signal: controller.signal });
        }
      })();

      await vi.runAllTimersAsync();
      await waiting;

      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends early when its signal aborts, even while waiting', async () => {
    const controller = new AbortController();
    const waiting = waitFor({ ms: HOUR_MS, signal: controller.signal });

    controller.abort();

    await expect(waiting).resolves.toBeUndefined();
  });
});
