import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { LiveEntry, LiveParams, PortFrame, SourcePort } from '../live/live.types.js';
import type {
  FakeDriver,
  FakeFrameStream,
  FakeSource,
  FakeSourcePort,
} from './source-port.types.js';

/** The request to follow a node's output, for a view of `owner` (the harness when not said). */
export function outputParams(params: {
  node: string;
  tail?: number;
  owner?: ViewOwner;
}): LiveParams {
  const { node, tail, owner = { by: 'harness' } } = params;

  return {
    source: { kind: 'node-output', node: nodeIdSchema.parse(node) },
    owner,
    ...(tail && { tail }),
  };
}

/** The request to follow an extension node's entries, for a view of `owner`. */
export function entriesParams(params: {
  node: string;
  owner: ViewOwner;
  types?: string[];
}): LiveParams {
  const { node, owner, types } = params;

  return {
    source: { kind: 'node-entries', node: nodeIdSchema.parse(node), ...(types && { types }) },
    owner,
  };
}

/** The source a test drives: items pushed are read in order, and `end` and `fail` finish it. */
function drivenSource<T>(open: { signal: AbortSignal }): {
  source: FakeDriver<T>;
  iterable: AsyncIterable<T>;
} {
  const queue: T[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let failure: { thrown: unknown } | undefined;
  let released = false;
  const poke = () => wake?.();

  async function* read(): AsyncGenerator<T> {
    try {
      for (;;) {
        const next = queue.shift();

        if (next !== undefined) {
          yield next;
        } else if (failure) {
          throw failure.thrown;
        } else if (ended || open.signal.aborted) {
          return;
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve;
            open.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }
      }
    } finally {
      released = true;
    }
  }

  const source: FakeDriver<T> = {
    signal: open.signal,
    push: (item) => {
      queue.push(item);
      poke();
    },
    end: () => {
      ended = true;
      poke();
    },
    fail: (thrown) => {
      failure = { thrown };
      poke();
    },
    released: () => released,
  };

  return { source, iterable: read() };
}

/**
 * A fake port: each `nodeOutput`, `nodeEntries` and `frames` call opens a source the test drives.
 * `frames` answers like the client's `followFrames`: a promise of the iterable.
 */
export function fakeSourcePort(): FakeSourcePort {
  const outputs: FakeSource<Uint8Array>[] = [];
  const entries: FakeSource<LiveEntry>[] = [];
  const frames: FakeFrameStream[] = [];

  const port: SourcePort = {
    nodeOutput: (params) => {
      const { source, iterable } = drivenSource<Uint8Array>(params);

      outputs.push({ ...source, node: params.node });

      return iterable;
    },
    nodeEntries: (params) => {
      const { source, iterable } = drivenSource<LiveEntry>(params);

      entries.push({ ...source, node: params.node, ...(params.types && { types: params.types }) });

      return iterable;
    },
    frames: (params) => {
      const { source, iterable } = drivenSource<PortFrame>(params);

      frames.push({ ...source, streams: params.streams });

      return Promise.resolve(iterable);
    },
  };

  return { port, outputs, entries, frames };
}
