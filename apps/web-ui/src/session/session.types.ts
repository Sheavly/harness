/** What the session store takes from outside, so a test fixes both. */
export type SessionStoreOptions = {
  /** Milliseconds since any fixed point; only differences are used. */
  now: () => number;
  /** Cryptographically random bytes; a test may supply a deterministic source. */
  randomBytes: (size: number) => Buffer;
};
