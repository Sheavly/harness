import type { ExtensionLiveFrame, ExtensionLiveSink } from '@sheavly/extension/live/live.types';
import { MAX_LIVE_STREAMS } from '@sheavly/protocol/live/live.constants';
import { SubscriptionError } from '../errors/subscription.errors.js';
import { MAX_LIVE_SUBSCRIBERS } from './live.constants.js';
import type { LiveFrames } from './live.types.js';

/** One reader of live frames: what it asked for, and the one newest frame it has not read of each. */
type Subscriber = {
  streams: ReadonlySet<string>;
  /** The newest unread frame of each stream, the stream updated longest ago first. Never a queue. */
  slots: Map<string, ExtensionLiveFrame>;
  /** Resolves the read that waits for a frame, if one does. */
  wake: (() => void) | undefined;
  /** Stops listening to the request's signal, so a follower that left keeps nothing of it. */
  unwatch: (() => void) | undefined;
  ended: boolean;
};

/**
 * Where the live frames of one conversation go: the extension host's sink in, and each follower
 * out. A follower holds at most the newest unread frame of each stream it follows, so one that
 * reads slower than a stream sees the newest frame and never a backlog: an older frame it did not
 * read is replaced, not queued. Nothing here keeps a frame once it is read or replaced, and no
 * frame is replayed: a follower sees only what is pushed after it joined. It reads and writes no
 * store, no channel and no file.
 */
export class LiveFramesHub {
  readonly #subscribers = new Set<Subscriber>();
  /** The streams an extension has open: a frame of any other is dropped, never delivered. */
  readonly #open = new Set<string>();
  #closed = false;

  /** What the extension host is given as its live sink. */
  readonly sink: ExtensionLiveSink = {
    open: (stream) => {
      this.#open.add(stream);
    },
    frame: (frame) => this.#offer(frame),
    close: (stream) => this.#closeStream(stream),
  };

  /**
   * Follows `streams` (one to four distinct names): the frames pushed from now on, the newest one
   * of each when the reader is slow. A name no extension has open yields nothing until one opens
   * it, so a UI that loads first misses nothing it could have shown, and a name nobody declares
   * yields nothing for ever. Ends when `signal` aborts, when the reader calls `return`, or when the
   * hub closes. Throws a `SubscriptionError`: `bad_request` for a list that is not one to four
   * distinct names, `too_many_subscriptions` when the conversation already has
   * `MAX_LIVE_SUBSCRIBERS` followers.
   */
  follow(params: { streams: readonly string[]; signal?: AbortSignal | undefined }): LiveFrames {
    const streams = new Set(params.streams);

    if (
      streams.size !== params.streams.length ||
      streams.size < 1 ||
      streams.size > MAX_LIVE_STREAMS
    ) {
      throw new SubscriptionError({
        reason: 'bad_request',
        message: 'A live request names one to four distinct streams',
      });
    }

    if (this.#subscribers.size >= MAX_LIVE_SUBSCRIBERS) {
      throw new SubscriptionError({
        reason: 'too_many_subscriptions',
        message: 'This conversation already serves as many live followers as it may',
      });
    }

    const subscriber: Subscriber = {
      streams,
      slots: new Map(),
      wake: undefined,
      unwatch: undefined,
      ended: false,
    };

    this.#join({ subscriber, signal: params.signal });

    return this.#readerOf(subscriber);
  }

  /** Ends every follower and refuses frames from now on: the conversation is closing. */
  close(): void {
    this.#closed = true;

    for (const subscriber of [...this.#subscribers]) this.#leave(subscriber);
  }

  /**
   * The bytes of the frames the followers have not read yet. Each follower counts its own slots,
   * though the frame is shared: it is the bound a conversation is held to, at most
   * `MAX_LIVE_SUBSCRIBERS` times four times the frame cap.
   */
  heldBytes(): number {
    let held = 0;

    for (const { slots } of this.#subscribers) {
      for (const frame of slots.values()) held += frame.bytes.byteLength;
    }

    return held;
  }

  /** Adds the follower, unless the hub is closed or the request is already over. */
  #join(params: { subscriber: Subscriber; signal: AbortSignal | undefined }): void {
    const { subscriber, signal } = params;

    if (this.#closed || signal?.aborted) {
      subscriber.ended = true;

      return;
    }

    this.#subscribers.add(subscriber);

    if (!signal) return;

    const onAbort = () => this.#leave(subscriber);

    signal.addEventListener('abort', onAbort, { once: true });
    subscriber.unwatch = () => signal.removeEventListener('abort', onAbort);
  }

  /** The reader of `subscriber`: it takes the frame updated longest ago, and waits when it has none. */
  #readerOf(subscriber: Subscriber): LiveFrames {
    const reader: LiveFrames = {
      [Symbol.asyncIterator]: () => reader,
      next: async () => {
        for (;;) {
          const [first] = subscriber.slots;

          if (first) {
            subscriber.slots.delete(first[0]);

            return { done: false, value: first[1] };
          }

          if (subscriber.ended) return { done: true, value: undefined };

          await new Promise<void>((resolve) => {
            // A second read at once would leave the first waiting for ever: let it look again.
            subscriber.wake?.();
            subscriber.wake = resolve;
          });
        }
      },
      return: () => {
        this.#leave(subscriber);

        return Promise.resolve({ done: true, value: undefined });
      },
    };

    return reader;
  }

  /** Puts the newest frame of its stream in the slot of each follower of it, replacing the unread one. */
  #offer(frame: ExtensionLiveFrame): void {
    if (this.#closed || !this.#open.has(frame.stream)) return;

    for (const subscriber of this.#subscribers) {
      if (!subscriber.streams.has(frame.stream)) continue;

      // Deleted first so the slot moves to the back: a stream that floods cannot keep a quiet one waiting.
      subscriber.slots.delete(frame.stream);
      subscriber.slots.set(frame.stream, frame);
      this.#wake(subscriber);
    }
  }

  /** Forgets what is unread of a stream that closed: nothing of it is delivered after. */
  #closeStream(stream: string): void {
    this.#open.delete(stream);

    for (const { slots } of this.#subscribers) slots.delete(stream);
  }

  /** Ends a follower: its slot is free and what it had not read is dropped. */
  #leave(subscriber: Subscriber): void {
    subscriber.ended = true;
    subscriber.slots.clear();
    subscriber.unwatch?.();
    this.#subscribers.delete(subscriber);
    this.#wake(subscriber);
  }

  #wake(subscriber: Subscriber): void {
    const wake = subscriber.wake;

    subscriber.wake = undefined;
    wake?.();
  }
}
