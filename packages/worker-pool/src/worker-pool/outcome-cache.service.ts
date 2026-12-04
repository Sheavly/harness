/**
 * What a job concluded, by the SHA-256 of the file's bytes (never its name), so a file that stays
 * in a conversation is parsed once and not on every model call. Least recently used goes first,
 * and it holds at most `maxEntries` results and `maxSize` in all, as `sizeOf` counts it (a text's
 * characters); a result larger than the whole budget is not kept. A failure that is a verdict on
 * the file is kept too, so a file that cannot be read does not cost a parse (or a deadline) on
 * every call. The caller decides what is worth keeping: this only bounds it.
 */
export class OutcomeCache<Outcome> {
  readonly #entries = new Map<string, Outcome>();
  readonly #maxEntries: number;
  readonly #maxSize: number;
  readonly #sizeOf: (outcome: Outcome) => number;
  #size = 0;

  constructor(params: {
    maxEntries: number;
    maxSize: number;
    sizeOf: (outcome: Outcome) => number;
  }) {
    this.#maxEntries = params.maxEntries;
    this.#maxSize = params.maxSize;
    this.#sizeOf = params.sizeOf;
  }

  /** The total size of what the cache holds. */
  get size(): number {
    return this.#size;
  }

  /** How many results the cache holds. */
  get entries(): number {
    return this.#entries.size;
  }

  /** The kept result for `key`, which becomes the most recently used. */
  get(key: string): Outcome | undefined {
    const outcome = this.#entries.get(key);

    if (outcome === undefined) return undefined;

    this.#entries.delete(key);
    this.#entries.set(key, outcome);

    return outcome;
  }

  /** Keeps `outcome` for `key`, dropping the least recently used until the bounds hold. */
  set(params: { key: string; outcome: Outcome }): void {
    const { key, outcome } = params;
    const size = this.#sizeOf(outcome);

    if (size > this.#maxSize) return;

    this.#forget(key);
    this.#entries.set(key, outcome);
    this.#size += size;

    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxEntries && this.#size <= this.#maxSize) break;

      this.#forget(oldest);
    }
  }

  #forget(key: string): void {
    const outcome = this.#entries.get(key);

    if (outcome === undefined) return;

    this.#entries.delete(key);
    this.#size -= this.#sizeOf(outcome);
  }
}
