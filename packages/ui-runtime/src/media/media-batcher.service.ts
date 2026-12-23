import { MAX_MEDIA_BATCH_EVENTS, MAX_MEDIA_RATE } from '@sheavly/protocol/view/media.constants';
import type { MediaInput, MediaInputBatch } from '@sheavly/protocol/view/media.types';
import { MEDIA_BATCH_WINDOW_MS, MEDIA_SEND_DEADLINE_MS } from './media.constants.js';
import type { MediaTimers, PushOutcome } from './media.types.js';

function isMove(event: MediaInput | undefined): boolean {
  return event?.t === 'pointer' && event.phase === 'move';
}

/**
 * Batches the input of one media component. An event waits at most `MEDIA_BATCH_WINDOW_MS` for the
 * batch it is in, a batch holds at most 64 events and is sent at once when it is full, and no more
 * than `maxRate` batches go in any second (the gap between two is at least `ceil(1000 / maxRate)`
 * milliseconds, measured on the injected monotonic clock). One batch is in flight at a time: what
 * arrives meanwhile waits in the queue, which is bounded, so a slow extension makes the runtime
 * drop pointer moves and wheel turns first and then the newest event, never grow. A move of the
 * pointer that follows a move is replaced by it, so a fast pointer is one event, not hundreds.
 * `send` is the one place a batch leaves; what it throws is reported and never rethrown. After
 * `close()` nothing is sent and what was queued is gone.
 */
export class MediaBatcher {
  readonly #queue: MediaInput[] = [];
  readonly #timers: MediaTimers;
  readonly #maxRate: () => number;
  readonly #send: (batch: MediaInputBatch, signal: AbortSignal) => Promise<void>;
  readonly #onThrow: (thrown: unknown) => void;
  #cancel: (() => void) | undefined;
  #cancelDeadline: (() => void) | undefined;
  #abortInFlight: (() => void) | undefined;
  #dueAt = 0;
  #firstAt = 0;
  #lastSentAt = Number.NEGATIVE_INFINITY;
  #inFlight = false;
  #closed = false;
  #dropped = 0;

  constructor(params: {
    timers: MediaTimers;
    /** The batches a second the component asked for, read for each batch: a patch may change it. */
    maxRate: () => number;
    /** Sends one batch; `signal` aborts when its deadline passes or the batcher closes. */
    send: (batch: MediaInputBatch, signal: AbortSignal) => Promise<void>;
    /** What `send` threw, which it should not, and the deadline error of a send that never settled. */
    onThrow: (thrown: unknown) => void;
  }) {
    this.#timers = params.timers;
    this.#maxRate = params.maxRate;
    this.#send = params.send;
    this.#onThrow = params.onThrow;
  }

  /** The events dropped for want of room since the batcher began. */
  dropped(): number {
    return this.#dropped;
  }

  /** Queues `input` for the next batch, collapsing a pointer move into the one before it. */
  push(input: MediaInput): PushOutcome {
    if (this.#closed) return 'dropped';

    if (isMove(input) && isMove(this.#queue.at(-1))) {
      this.#queue[this.#queue.length - 1] = input;

      return 'coalesced';
    }

    if (this.#queue.length >= MAX_MEDIA_BATCH_EVENTS && !this.#makeRoom()) {
      this.#dropped += 1;
      this.#plan('now');

      return 'dropped';
    }

    if (this.#queue.length === 0) this.#firstAt = this.#timers.now();

    this.#queue.push(input);
    this.#plan(this.#queue.length >= MAX_MEDIA_BATCH_EVENTS ? 'now' : 'window');

    return 'queued';
  }

  /** Sends what is queued as soon as the rate allows, rather than at the end of the window. */
  flushSoon(): void {
    this.#plan('now');
  }

  /** Drops what is queued, and the timer that would have sent it: for a change after which it must not go. */
  clear(): void {
    this.#cancel?.();
    this.#cancel = undefined;
    this.#queue.length = 0;
  }

  /**
   * Stops the batcher: no timer is left, what was queued is dropped and not sent, and a batch in
   * flight is aborted and no longer waited for.
   */
  close(): void {
    this.#closed = true;
    this.clear();
    this.#cancelDeadline?.();
    this.#cancelDeadline = undefined;
    this.#abortInFlight?.();
    this.#abortInFlight = undefined;
  }

  /** Frees a place by dropping the oldest move or wheel turn, which the next one replaces. */
  #makeRoom(): boolean {
    const at = this.#queue.findIndex((event) => isMove(event) || event.t === 'wheel');

    if (at < 0) return false;

    this.#queue.splice(at, 1);
    this.#dropped += 1;

    return true;
  }

  #minInterval(): number {
    const rate = Math.min(Math.max(Math.floor(this.#maxRate()), 1), MAX_MEDIA_RATE);

    return Math.ceil(1000 / rate);
  }

  /** Arranges for the queue to be sent: at the end of its window (`window`) or as soon as allowed (`now`), never faster than the rate. */
  #plan(kind: 'window' | 'now'): void {
    if (this.#closed || this.#inFlight || this.#queue.length === 0) return;

    const now = this.#timers.now();
    const wanted = kind === 'now' ? now : this.#firstAt + MEDIA_BATCH_WINDOW_MS;
    const dueAt = Math.max(wanted, this.#lastSentAt + this.#minInterval());

    if (this.#cancel && this.#dueAt <= dueAt) return;

    this.#cancel?.();
    this.#cancel = undefined;

    if (dueAt <= now) {
      this.#fire();

      return;
    }

    this.#dueAt = dueAt;
    this.#cancel = this.#timers.after(dueAt - now, () => {
      this.#cancel = undefined;
      this.#fire();
    });
  }

  #fire(): void {
    if (this.#closed || this.#inFlight || this.#queue.length === 0) return;

    const now = this.#timers.now();

    // A timer that fires early is not a reason to break the rate: it plans again.
    if (now < this.#lastSentAt + this.#minInterval()) {
      this.#plan('now');

      return;
    }

    const batch = this.#queue.splice(0, MAX_MEDIA_BATCH_EVENTS);

    this.#lastSentAt = now;
    this.#firstAt = now;
    this.#inFlight = true;
    void this.#deliver(batch);
  }

  /**
   * Sends one batch under a deadline: past `MEDIA_SEND_DEADLINE_MS` the call is aborted and
   * reported, and the batcher goes on, so a send that never settles cannot hold the input for good.
   * What a send settles with after that is ignored.
   */
  async #deliver(batch: MediaInputBatch): Promise<void> {
    const controller = new AbortController();
    let settled = false;
    const finish = () => {
      if (settled) return;

      settled = true;
      this.#cancelDeadline?.();
      this.#cancelDeadline = undefined;
      this.#abortInFlight = undefined;
      this.#inFlight = false;
      this.#plan('window');
    };

    this.#abortInFlight = () => {
      controller.abort();
    };

    this.#cancelDeadline = this.#timers.after(MEDIA_SEND_DEADLINE_MS, () => {
      const late = new DOMException('A media batch ran past its deadline', 'TimeoutError');

      controller.abort(late);
      this.#onThrow(late);
      finish();
    });

    try {
      await this.#send(batch, controller.signal);
    } catch (caughtError) {
      if (!settled) this.#onThrow(caughtError);
    } finally {
      finish();
    }
  }
}
