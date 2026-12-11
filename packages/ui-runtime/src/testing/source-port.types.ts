import type { LiveEntry, SourcePort } from '../live/live.types.js';

/** One source the fake port opened, to push to and to inspect. */
export type FakeSource<T> = {
  node: string;
  types?: readonly string[];
  signal: AbortSignal;
  push(item: T): void;
  end(): void;
  fail(thrown: unknown): void;
  /** True once the runtime stopped reading it (the iterator's `return` ran). */
  released(): boolean;
};

/** A `SourcePort` that records each source the runtime opens and lets a test drive it. */
export type FakeSourcePort = {
  port: SourcePort;
  outputs: FakeSource<Uint8Array>[];
  entries: FakeSource<LiveEntry>[];
};
