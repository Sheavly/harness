import type { LiveEntry, PortFrame, SourcePort } from '../live/live.types.js';

/** What a test drives of a source the runtime opened: it pushes items, ends it or fails it. */
export type FakeDriver<T> = {
  signal: AbortSignal;
  push(item: T): void;
  end(): void;
  fail(thrown: unknown): void;
  /** True once the runtime stopped reading it (the iterator's `return` ran). */
  released(): boolean;
};

/** One source the fake port opened, to push to and to inspect. */
export type FakeSource<T> = FakeDriver<T> & {
  node: string;
  types?: readonly string[];
};

/** One frame stream the fake port opened. */
export type FakeFrameStream = FakeDriver<PortFrame> & { streams: readonly string[] };

/** A `SourcePort` that records each source the runtime opens and lets a test drive it. */
export type FakeSourcePort = {
  port: SourcePort;
  outputs: FakeSource<Uint8Array>[];
  entries: FakeSource<LiveEntry>[];
  frames: FakeFrameStream[];
};
