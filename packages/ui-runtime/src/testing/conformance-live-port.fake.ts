import type { LiveFixtureChunk, LiveFixtureSource } from '../conformance/conformance.types.js';
import type { LiveEntry, PortFrame, SourcePort } from '../live/live.types.js';
import { boundLogsOf } from '../live/bound-logs.utils.js';
import { yieldTurn } from '../live/yield-turn.helper.js';
import type { UiRuntime } from '../runtime/runtime.types.js';
import { TEXT_SURFACE_ORDER } from '../text/text.constants.js';

type OutputFixtureSource = Extract<LiveFixtureSource, { kind: 'node-output' }>;
type EntriesFixtureSource = Extract<LiveFixtureSource, { kind: 'node-entries' }>;
type FramesFixtureSource = Extract<LiveFixtureSource, { kind: 'frames' }>;

/** The time a fixture's frames carry: the fixture is data, so it is not the clock's. */
const FIXTURE_FRAME_TIME = 1_700_000_000_000;

/** The turns of the event loop a UI is given to read the fixture's sources; they are finite. */
const SETTLE_TURNS = 200;

function encodeChunk(chunk: LiveFixtureChunk): Uint8Array {
  return 'bytes' in chunk ? Uint8Array.from(chunk.bytes) : new TextEncoder().encode(chunk.text);
}

async function* outputChunks(source: OutputFixtureSource | undefined): AsyncGenerator<Uint8Array> {
  for (const chunk of source?.chunks ?? []) yield encodeChunk(chunk);

  if (source?.finish === 'fail') throw new Error('the fixture source failed');
}

async function* entriesOf(source: EntriesFixtureSource | undefined): AsyncGenerator<LiveEntry> {
  for (const entry of source?.entries ?? []) yield entry;
}

/** The frames a fixture's stream gives, as the port delivers them (the header the contract says). */
async function* framesOf(params: {
  sources: readonly LiveFixtureSource[];
  stream: string | undefined;
}): AsyncGenerator<PortFrame> {
  const source = params.sources.find(
    (candidate): candidate is FramesFixtureSource =>
      candidate.kind === 'frames' && candidate.stream === params.stream,
  );

  for (const { bytes, ...header } of source?.frames ?? []) {
    yield {
      header: { ...header, stream: source?.stream ?? '', at: FIXTURE_FRAME_TIME },
      bytes: Uint8Array.from(bytes),
    };
  }
}

/**
 * A `SourcePort` that serves what a `live` fixture's nodes give, by node id: a command's chunks in
 * order and then the end (or a failure), an extension node's entries and then the end. A node the
 * fixture does not name is an empty source that ends.
 */
export function fixturePort(sources: readonly LiveFixtureSource[]): SourcePort {
  return {
    frames: ({ streams }) => Promise.resolve(framesOf({ sources, stream: streams[0] })),
    nodeOutput: ({ node }) =>
      outputChunks(
        sources.find((source): source is OutputFixtureSource => {
          return source.kind === 'node-output' && source.node === node;
        }),
      ),
    nodeEntries: ({ node }) =>
      entriesOf(
        sources.find((source): source is EntriesFixtureSource => {
          return source.kind === 'node-entries' && source.node === node;
        }),
      ),
  };
}

/**
 * Follows the source of every bound log the views of `runtime` hold, as a UI that draws them does,
 * and gives back what that UI needs: `settled` waits until every source has been read to its end
 * (bounded), and `stop` lets them go.
 */
export function followBoundLogs(runtime: UiRuntime): { settled(): Promise<void>; stop(): void } {
  const stops = TEXT_SURFACE_ORDER.flatMap((surface) =>
    runtime.views(surface).flatMap((view) =>
      boundLogsOf(view.root).map((log) =>
        runtime.live().subscribe({
          params: { source: log.source, owner: view.owner, ...(log.tail && { tail: log.tail }) },
          listener: () => undefined,
        }),
      ),
    ),
  );

  return {
    settled: async () => {
      for (let turn = 0; turn < SETTLE_TURNS && runtime.live().hasLive(); turn += 1) {
        await yieldTurn();
      }
    },
    stop: () => {
      for (const stop of stops) stop();
    },
  };
}
