import { notifyAll } from './listeners.helper.js';
import { copiedForListeners } from './run-copy.utils.js';
import type { FeedListener, FeedRecord } from './sessions.types.js';

/**
 * Where what the loops of a session tree make is heard, in one order: each event and each item
 * event, as a `FeedRecord`. Beside the combined stream and never in it: nothing is numbered, kept
 * or replayed here. A listener hears a record at the moment it is published, in the order it was
 * published (which is the order the loop made it in, events and items alike), and is handed a
 * frozen copy.
 *
 * A publish from inside a listener is queued: the outermost publish delivers the records in the
 * order they were queued, and the nested one is heard after the record being delivered has reached
 * every listener, so all listeners see one order. A listener that throws is isolated as the
 * registry's other listeners are (`notifyAll`).
 */
export class RunFeed {
  readonly #listeners = new Set<FeedListener>();
  readonly #queue: FeedRecord[] = [];
  #delivering = false;

  /** Whether anything listens: a record is only worth stamping and copying then. */
  get listening(): boolean {
    return this.#listeners.size > 0;
  }

  /** Calls `listener` for every record published from now on. Returns a function that stops it. */
  subscribe(listener: FeedListener): () => void {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Tells every listener, now, about `record`, or, inside a listener, once the record being
   * delivered has reached all of them. The copy is made only when something listens, since the
   * loop publishes an item for each chunk and tool: with no listener nothing is copied. A record
   * is degraded when it cannot be copied (`copiedForListeners`), never failed. Never throws.
   */
  publish(record: FeedRecord): void {
    if (this.#listeners.size === 0) return;

    const copy = copiedForListeners(record);

    if (copy) this.#queue.push(copy);

    if (this.#delivering) return;

    this.#deliverQueued();
  }

  #deliverQueued(): void {
    this.#delivering = true;

    try {
      for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
        this.#deliver(next);
      }
    } finally {
      this.#delivering = false;
    }
  }

  /** A listener stopped while this record is being delivered does not hear it. */
  #deliver(record: FeedRecord): void {
    for (const listener of [...this.#listeners]) {
      if (this.#listeners.has(listener)) notifyAll({ listeners: [listener], value: record });
    }
  }
}
