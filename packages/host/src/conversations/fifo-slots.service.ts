/** A caller waiting for a slot: `grant` gives it the slot it waited for. */
type Waiter = { grant: () => void };

/**
 * `limit` slots handed out in the order they were asked for. A caller that asks while none is free
 * waits its turn, and leaves the line, rejecting with the signal's reason, when its `signal` aborts.
 */
export class FifoSlots {
  readonly #limit: number;
  readonly #waiting: Waiter[] = [];
  #held = 0;

  constructor(limit: number) {
    this.#limit = limit;
  }

  /** Nothing holds a slot and nothing waits for one. */
  get idle(): boolean {
    return this.#held === 0 && this.#waiting.length === 0;
  }

  /**
   * Takes a slot and resolves with the call that gives it back (calling it twice gives back one).
   * Rejects with the signal's reason when it has aborted, or aborts while this waits.
   */
  async acquire(signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();

    if (this.#held < this.#limit && this.#waiting.length === 0) {
      this.#held += 1;

      return this.#releaser();
    }

    const turn = await new Promise<'granted' | 'aborted'>((resolve) => {
      const onAbort = () => {
        this.#waiting.splice(this.#waiting.indexOf(waiter), 1);
        resolve('aborted');
      };
      const waiter: Waiter = {
        grant: () => {
          signal?.removeEventListener('abort', onAbort);
          this.#held += 1;
          resolve('granted');
        },
      };

      this.#waiting.push(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });

    // Throws the signal's own reason: a caller that left the line learns why.
    if (turn === 'aborted') signal?.throwIfAborted();

    return this.#releaser();
  }

  #releaser(): () => void {
    let given = false;

    return () => {
      if (given) return;
      given = true;
      this.#held -= 1;
      this.#waiting.shift()?.grant();
    };
  }
}
