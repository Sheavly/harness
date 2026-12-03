/**
 * A fixed number of connections shared by whoever asks: `take` resolves when one is free, in the
 * order they were asked for, and `release` gives it to the next to wait or frees it.
 */
export class ConnectionSlots {
  #held = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  /**
   * Resolves `true` once the caller holds a slot, which it gives back with `release`; resolves
   * `false`, holding none, when `signal` aborts first.
   */
  take(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);

    if (this.#held < this.limit) {
      this.#held += 1;

      return Promise.resolve(true);
    }

    const granted = Promise.withResolvers<boolean>();
    const grant = () => {
      signal.removeEventListener('abort', leave);
      granted.resolve(true);
    };
    const leave = () => {
      this.#waiting.splice(this.#waiting.indexOf(grant), 1);
      granted.resolve(false);
    };

    this.#waiting.push(grant);
    signal.addEventListener('abort', leave, { once: true });

    return granted.promise;
  }

  /** Gives a slot back: the next to wait holds it at once, else it is free. */
  release(): void {
    const next = this.#waiting.shift();

    if (next) next();
    else this.#held -= 1;
  }
}
