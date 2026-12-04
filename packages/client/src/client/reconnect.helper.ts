import { ZodError } from 'zod';
import {
  AnswerError,
  AnswerTooLargeError,
  RefusedError,
  StreamLostError,
} from '../errors/client.errors.js';
import type { ReconnectProgress } from './client.types.js';
import { RECONNECT_INITIAL_MS, RECONNECT_MAX_MS } from './reconnect.constants.js';

/** Waits `ms`, or until `signal` aborts (it then resolves early; the caller checks the signal). */
export function waitFor(params: { ms: number; signal: AbortSignal }): Promise<void> {
  const { ms, signal } = params;

  return new Promise((resolve) => {
    // A reconnecting stream waits many times on one signal: each wait takes its listener off when
    // the timer fires, or an hour of attempts would pile up hundreds of them.
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Whether reconnecting can help: a dropped connection, a server that failed or one that serves as
 * many subscriptions as it may (`429`, which says to ask again when one has ended: a client that
 * leaves a connection and opens another meets it for a moment), yes; a refusal (the request itself
 * is wrong), an entry the contract does not allow or a frame past what the client reads, no, since
 * asking again gets the same answer.
 */
function canReconnectAfter(error: unknown): boolean {
  if (error instanceof RefusedError) return error.status >= 500 || error.status === 429;

  return !(
    error instanceof AnswerError ||
    error instanceof AnswerTooLargeError ||
    error instanceof ZodError
  );
}

/** The run of failed attempts is over: a frame arrived, or a connection stayed up. */
export function stopFailing(progress: ReconnectProgress): void {
  progress.failures = 0;
  progress.failingSince = undefined;
}

/**
 * Counts a failed attempt and returns how long to wait before the next. Throws the error when
 * reconnecting cannot help, and `StreamLostError` when `attempts` (when given) in a row have
 * failed or they have failed for `budgetMs`.
 */
export function backoffAfter(params: {
  error: unknown;
  progress: ReconnectProgress;
  attempts: number | undefined;
  budgetMs: number;
}): number {
  const { error, progress, attempts, budgetMs } = params;

  if (!canReconnectAfter(error)) throw error;

  progress.failures += 1;
  progress.failingSince ??= performance.now();

  const failedFor = performance.now() - progress.failingSince;

  if ((attempts !== undefined && progress.failures > attempts) || failedFor >= budgetMs) {
    throw new StreamLostError({ attempts: progress.failures - 1, cause: error });
  }

  return Math.min(RECONNECT_INITIAL_MS * 2 ** (progress.failures - 1), RECONNECT_MAX_MS);
}
