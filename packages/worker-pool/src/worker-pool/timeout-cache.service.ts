/**
 * A short-lived memory of reads that hit the job's deadline, by the SHA-256 of the file's bytes, so
 * a file that is costly to parse does not cost a full deadline on every model call. An entry lives
 * `ttlMs`, then the file is tried again. It holds at most `maxEntries`: every entry has the same
 * lifetime, so the oldest is also the first to expire, and the oldest goes first. Kept apart from
 * `OutcomeCache` because a timeout is not a verdict on the file and must expire.
 */
export class TimeoutCache<Value> {
  readonly #entries = new Map<string, { value: Value; expiresAt: number }>();
  readonly #ttlMs: number;
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(params: { ttlMs: number; maxEntries: number; now: () => number }) {
    this.#ttlMs = params.ttlMs;
    this.#maxEntries = params.maxEntries;
    this.#now = params.now;
  }

  /** How many entries the cache holds, expired ones not yet dropped included. */
  get entries(): number {
    return this.#entries.size;
  }

  /** What was remembered for `key`, unless its time is up (then it is dropped). */
  get(key: string): Value | undefined {
    const entry = this.#entries.get(key);

    if (!entry) return undefined;

    if (entry.expiresAt <= this.#now()) {
      this.#entries.delete(key);

      return undefined;
    }

    return entry.value;
  }

  /** Remembers `value` for `key` for the time to live, dropping what expired and then the oldest past the bound. */
  remember(params: { key: string; value: Value }): void {
    const { key, value } = params;

    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#ttlMs });
    this.#dropExpiredAndOverflow();
  }

  /** Forgets `key`: a later answer that is not a timeout replaces what was remembered. */
  forget(key: string): void {
    this.#entries.delete(key);
  }

  #dropExpiredAndOverflow(): void {
    const now = this.#now();

    for (const [key, entry] of this.#entries) {
      if (this.#entries.size <= this.#maxEntries && entry.expiresAt > now) break;

      this.#entries.delete(key);
    }
  }
}
