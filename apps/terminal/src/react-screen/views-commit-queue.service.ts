import type { PlacedView } from '../views/view-placer.types.js';
import { COMMIT_QUEUE_MAX_VIEWS, COMMIT_ROWS_PER_TICK } from './react-screen.constants.js';

/**
 * The views waiting to be written to the scrollback, and how many rows of them a tick may write.
 * `flush` writes them in the order they were added, each as one block, until the rows of the tick
 * are used; what is left, and what did not fit the queue, is told in one line and dropped, never
 * kept for the next tick, so a backend that puts and removes views without end cannot fill the
 * scrollback or the memory. A block is drawn only when it is written.
 */
export class ViewsCommitQueue {
  readonly #rowsOf: (placed: PlacedView) => string[];
  readonly #write: (text: string) => void;
  #queued: PlacedView[] = [];
  #overflow = 0;

  /** `rowsOf` draws one view for the scrollback; `write` takes the rows of a block, ending with a line break. */
  constructor(params: { rowsOf: (placed: PlacedView) => string[]; write: (text: string) => void }) {
    this.#rowsOf = params.rowsOf;
    this.#write = params.write;
  }

  /** Whether something waits to be written: the screen's timer is set for it. */
  get waiting(): boolean {
    return this.#queued.length > 0 || this.#overflow > 0;
  }

  /** How many views are held, at most `COMMIT_QUEUE_MAX_VIEWS`: those past it are only counted. */
  get size(): number {
    return this.#queued.length;
  }

  /** Queues views to write; those past the queue's size are only counted. */
  add(placed: readonly PlacedView[]): void {
    for (const view of placed) {
      if (this.#queued.length < COMMIT_QUEUE_MAX_VIEWS) this.#queued.push(view);
      else this.#overflow += 1;
    }
  }

  /** Writes what fits the rows of a tick, then one line for the views that did not, and empties the queue. */
  flush(): void {
    const queued = this.#queued;
    let notShown = this.#overflow;
    let budget = COMMIT_ROWS_PER_TICK;

    this.#queued = [];
    this.#overflow = 0;

    for (const [at, placed] of queued.entries()) {
      const rows = this.#rowsOf(placed);

      // A row for the blank line that ends the block.
      if (rows.length + 1 > budget) {
        notShown += queued.length - at;
        break;
      }

      budget -= rows.length + 1;
      this.#write(`${rows.join('\n')}\n\n`);
    }

    if (notShown > 0) this.#write(`… ${String(notShown)} views not shown\n\n`);
  }
}
