import type { LiveFrameHeader } from '@sheavly/protocol/live/live.types';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';

/** The live data a `log` component binds to, as the wire says it (a `node-output` or `node-entries` reference). */
export type LiveSource = NonNullable<ViewComponentOf<'log'>['source']>;

/** A `log` that is bound to a source, which is what a UI follows while it draws it. */
export type BoundLog = ViewComponentOf<'log'> & { source: LiveSource };

/** One entry of an extension node's sequence, as a source delivers it. */
export type LiveEntry = { type: string; text: string };

/**
 * What a UI wires from its transport (the client's `followNode`, a replay, a test); this package
 * never imports the client. Each method is pull-style: the runtime reads the next item only when
 * it is ready for it, so a slow runtime holds the source back instead of buffering. `signal` is
 * aborted when the last subscriber of the source leaves or the runtime closes: the source must
 * stop and release what it holds. An iterable that ends means the source ended; one that throws
 * means it failed. What it delivers is untrusted.
 */
export type SourcePort = {
  /** The output of a command or service node: raw bytes, which may cut a character anywhere. */
  nodeOutput(params: { node: string; signal: AbortSignal }): AsyncIterable<Uint8Array>;
  /** The entries of an extension node, of the entry types named (all of them when none are). */
  nodeEntries(params: {
    node: string;
    types?: readonly string[];
    signal: AbortSignal;
  }): AsyncIterable<LiveEntry>;
  /**
   * The live frames of the named streams, as the client's `followFrames` yields them (it is
   * wired as `({ streams, signal }) => followFrames({ client, id, streams, signal })`). Resolves
   * once the server accepted the request and rejects on a refusal. A port without it follows no
   * frames. The runtime asks for one stream at a time, and what it delivers is untrusted.
   */
  frames?(params: {
    streams: readonly string[];
    signal: AbortSignal;
  }): Promise<AsyncIterable<PortFrame>>;
};

/**
 * One frame as the port delivers it: the header its schema parsed and the payload. The runtime
 * reads both again as untrusted: a port is not trusted to have checked.
 */
export type PortFrame = { header: LiveFrameHeader; bytes: Uint8Array };

/** What a handler opens a source with: the request, the port and the signal that stops it. */
export type OpenParams = {
  source: LiveSource;
  owner: ViewOwner;
  port: SourcePort;
  signal: AbortSignal;
};

/**
 * What a followed source keeps for its listeners, which `markChanged` and `notifyListeners` work on:
 * who listens, a version and the snapshot built from the last change, and whether the listeners
 * have been told (`dirty`) or are about to be (`notifying`).
 */
export type Notifiable = {
  subscriptions: Set<{ listener: () => void }>;
  version: number;
  snapshot: unknown;
  dirty: boolean;
  notifying: boolean;
};

/** A throw the live sources caught and did not let out: only the kind is counted, never the value. */
export type LiveThrow = {
  kind: 'errors' | 'listenerErrors' | 'sourceErrors';
  thrown: unknown;
};

/**
 * What a bound log asks to follow. `owner` is the view's owner: an extension's view may follow the
 * entries of its own entry types only (`<extension>.<name>`), and the harness's views none. `tail`
 * is how many lines to keep (`DEFAULT_LIVE_TAIL` when absent).
 */
export type LiveParams = { source: LiveSource; owner: ViewOwner; tail?: number };

/**
 * Where a followed source stands. `idle`: nobody follows it. `live`: it is being read. `ended`:
 * it finished, and the lines it gave are kept. `failed`: it threw, and the lines it gave are kept.
 * `unavailable`: it cannot be followed here (no port, too many sources, an entry type the view
 * does not own).
 */
export type LiveStatus = 'idle' | 'live' | 'ended' | 'failed' | 'unavailable';

/**
 * The lines of a followed source at one moment, oldest first. The lines are raw text: a UI draws
 * one only through `sgrToRuns`. The object is the same one until the source changes, so it is a
 * store snapshot; `version` changes with it.
 */
export type LiveSnapshot = {
  status: LiveStatus;
  lines: readonly string[];
  version: number;
};

/**
 * What a renderer reads a bound log's lines through: the snapshot of a source for the view being
 * drawn, whose owner it already knows. It only reads: following a source is the app's business
 * (`LiveSources.subscribe`), so a renderer never starts or stops a node's output.
 */
export type LiveReader = {
  snapshot(params: { source: LiveSource; tail?: number }): LiveSnapshot;
};

/** The live sources of one runtime. */
export type LiveSources = {
  /**
   * Starts following the source (once for all the subscribers that ask for the same source, owner
   * and tail) and calls `listener` whenever its snapshot changes. The last unsubscribe stops the
   * source; its lines are dropped with it. Never throws.
   */
  subscribe(params: { params: LiveParams; listener: () => void }): () => void;
  /** The lines now; an `idle` snapshot with no lines while nobody follows. */
  snapshot(params: LiveParams): LiveSnapshot;
  /** True while that source is being read. */
  isLive(params: LiveParams): boolean;
  /** True while any source is being read, which a UI that commits its output holds back for. */
  hasLive(): boolean;
};
