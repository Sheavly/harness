import { now } from '@sheavly/core/clock/clock.helper';
import type { IdleLimits } from './idle-limits.service.js';
import {
  MAX_SWEEP_INTERVAL_MS,
  MIN_SWEEP_INTERVAL_MS,
  SWEEPS_PER_TIMEOUT,
} from './idle-sweeper.constants.js';

/**
 * How often to look for idle sub-agents past `timeoutMs`: a fraction of the time, kept between the
 * sweeper's bounds so a very short time does not make it spin and a very long one still looks
 * every minute.
 */
export function sweepIntervalOf(timeoutMs: number): number {
  return Math.min(
    MAX_SWEEP_INTERVAL_MS,
    Math.max(MIN_SWEEP_INTERVAL_MS, Math.floor(timeoutMs / SWEEPS_PER_TIMEOUT)),
  );
}

/**
 * Closes the idle sub-agents that stayed idle longer than a time, on a timer, silently and as
 * `idle_time` (`IdleLimits.closeIdleSince`). One instance per `runServices` call. A message or a
 * run resets an agent's idle-since (`IdleAgents`), so it is never counted from before.
 *
 * `start` sweeps once at once, which is what closes the restored agents of a reopened conversation
 * that have been idle past the time (their idle-since is the stored one, clamped), and then on a
 * timeout chain that does not keep the process alive (`unref`). It stops for good on `stop` or
 * when `signal` aborts, which clears the timer; a tick that finds it stopped does nothing, so it
 * never acts on a registry of a conversation that was closed. With no positive time it does
 * nothing and holds no timer. This limit is a courtesy, so no error of a sweep may end the server
 * or stop a conversation from opening: every one, in a tick and in the first sweep, is handed to
 * `onSweepError` (which must not throw) and dropped, and the next tick tries again; a protected
 * agent is simply found again then.
 */
export class IdleSweeper {
  readonly #limits: IdleLimits;
  readonly #timeoutMs: number;
  readonly #signal: AbortSignal | undefined;
  readonly #onSweepError: ((error: unknown) => void) | undefined;
  /** The listener of `signal`, kept so `stop` can take it off. */
  readonly #onAbort = (): void => {
    this.stop();
  };
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  private constructor(params: {
    limits: IdleLimits;
    timeoutMs: number;
    signal: AbortSignal | undefined;
    onSweepError: ((error: unknown) => void) | undefined;
  }) {
    this.#limits = params.limits;
    this.#timeoutMs = params.timeoutMs;
    this.#signal = params.signal;
    this.#onSweepError = params.onSweepError;
  }

  /**
   * Starts sweeping when `timeoutMs` (milliseconds an idle sub-agent may stay idle) is positive;
   * 0 or none is off and no timer is made. Built after `limits`' `IdleAgents`.
   */
  static start(params: {
    limits: IdleLimits;
    timeoutMs?: number | undefined;
    signal?: AbortSignal | undefined;
    /** Told every error of a sweep, which is then dropped; none: dropped unheard. Must not throw. */
    onSweepError?: ((error: unknown) => void) | undefined;
  }): IdleSweeper {
    const { limits, timeoutMs = 0, signal, onSweepError } = params;
    const sweeper = new IdleSweeper({ limits, timeoutMs, signal, onSweepError });

    if (timeoutMs <= 0) {
      sweeper.#stopped = true;

      return sweeper;
    }

    signal?.addEventListener('abort', sweeper.#onAbort, { once: true });
    sweeper.#tick();

    return sweeper;
  }

  /** Stops for good and clears the timer; calling it again changes nothing. */
  stop(): void {
    this.#stopped = true;
    this.#signal?.removeEventListener('abort', this.#onAbort);

    if (this.#timer !== undefined) clearTimeout(this.#timer);

    this.#timer = undefined;
  }

  #tick(): void {
    this.#timer = undefined;

    if (this.#stopped || this.#signal?.aborted === true) {
      this.stop();

      return;
    }

    try {
      this.#limits.closeIdleSince({ before: now() - this.#timeoutMs });
    } catch (caughtError) {
      // A limit that is only a courtesy must never end the server (a throw in a timer callback is
      // an uncaught exception) or stop a conversation from opening (this is also the first sweep):
      // the error is reported, and the next tick tries again.
      this.#onSweepError?.(caughtError);
    }

    this.#schedule();
  }

  #schedule(): void {
    if (this.#stopped) return;

    this.#timer = setTimeout(() => {
      this.#tick();
    }, sweepIntervalOf(this.#timeoutMs));
    // A conversation that has nothing else to do must be free to end the process.
    this.#timer.unref();
  }
}
