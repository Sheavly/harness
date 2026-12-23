import { MAX_LIVE_STREAMS } from '@sheavly/protocol/live/live.constants';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { drainIterator, markChanged, stopIterator } from '../live/follow-support.helper.js';
import type { LiveThrow, SourcePort } from '../live/live.types.js';
import { decodeFrame } from './frame-decode.utils.js';
import { canFollowStream, followKeyOf, openFrames } from './frame-handlers.helper.js';
import { IDLE_FRAME_SNAPSHOT, UNAVAILABLE_FRAME_SNAPSHOT } from './frames.constants.js';
import type {
  FrameParams,
  FrameSnapshot,
  FrameSources,
  FrameStatus,
  MediaFrame,
} from './frames.types.js';

type Subscription = { listener: () => void };

/** One stream being followed, shared by every subscriber that asked for it. */
type Following = {
  /** The owner's extension and the stream (`followKeyOf`): one owner's following never serves another. */
  key: string;
  stream: string;
  owner: ViewOwner;
  controller: AbortController;
  subscriptions: Set<Subscription>;
  status: FrameStatus;
  version: number;
  /** The one frame held: the newest this stream gave. */
  frame: MediaFrame | undefined;
  /** The `seq` of the frame held, so a frame that is not newer is dropped. */
  newest: number;
  /** Built when read and dropped when the stream changes, so a read of an unchanged stream is the same object. */
  snapshot: FrameSnapshot | undefined;
  /** What the port opened, kept to ask it to stop (`return`) when the last listener leaves. */
  iterator: AsyncIterator<unknown> | undefined;
  dirty: boolean;
  notifying: boolean;
};

/**
 * The frame streams of one runtime. It follows a stream through the port while somebody listens
 * and holds ONE frame for it, the newest: a frame that arrives replaces the held one, one that is
 * not newer is dropped, and nothing is queued, so a slow UI sees the latest picture and the
 * runtime's memory is one frame for each stream however fast the port delivers. Each frame is
 * read as untrusted and decoded once (`decodeFrame`); every subscriber shares that object.
 * Listeners are told at most once for each turn of the event loop, and after `CHUNKS_PER_TURN`
 * frames the loop yields so a stream that always has the next frame cannot hold it for ever.
 * `MAX_LIVE_STREAMS` bounds the streams read at once, counted until the port's iteration settles
 * (a port that ignores the abort keeps its slot), and a stream past it is `unavailable`. The last
 * listener to leave aborts the port, asks the iterator to stop and drops the frame, and anything
 * the port delivers after that goes nowhere. Nothing here throws into a caller: a failing stream
 * is a `failed` status and a throwing listener is reported to `onThrow`.
 */
export class FrameSourcesService implements FrameSources {
  /** By owner and stream (`followKeyOf`), so a following is only ever reached by the owner that made it. */
  readonly #followings = new Map<string, Following>();
  readonly #port: SourcePort | undefined;
  readonly #onThrow: (report: LiveThrow) => void;
  #closed = false;
  #unsettled = 0;

  constructor(wiring: { port?: SourcePort; onThrow: (report: LiveThrow) => void }) {
    this.#onThrow = wiring.onThrow;
    this.#port = wiring.port;
  }

  subscribe(params: { params: FrameParams; listener: () => void }): () => void {
    const { params: wanted, listener } = params;
    const following = this.#followingFor(wanted);

    if (following === undefined) return () => undefined;

    const subscription: Subscription = { listener };

    following.subscriptions.add(subscription);

    return () => this.#leave({ following, subscription });
  }

  snapshot(params: FrameParams): FrameSnapshot {
    // Judged for THIS caller first: a stream another extension follows is not this one's to read,
    // however live it is, and a harness view reads none.
    if (!this.#canFollow(params)) return UNAVAILABLE_FRAME_SNAPSHOT;

    const following = this.#followings.get(followKeyOf(params));

    if (following === undefined) {
      return this.#unsettled < MAX_LIVE_STREAMS ? IDLE_FRAME_SNAPSHOT : UNAVAILABLE_FRAME_SNAPSHOT;
    }

    following.snapshot ??= {
      status: following.status,
      frame: following.frame,
      version: following.version,
    };

    return following.snapshot;
  }

  /** Stops every stream and drops every listener; what a port still delivers is ignored. */
  close(): void {
    this.#closed = true;

    for (const following of [...this.#followings.values()]) this.#release(following);
  }

  #canFollow(params: FrameParams): boolean {
    return canFollowStream({ port: this.#port, ...params });
  }

  /** The following to join: the one that is running, or a new one when the port, the owner and the cap allow it. */
  #followingFor(params: FrameParams): Following | undefined {
    if (this.#closed || !this.#canFollow(params)) return undefined;

    const key = followKeyOf(params);
    const running = this.#followings.get(key);

    if (running) return running;

    if (this.#unsettled >= MAX_LIVE_STREAMS) return undefined;

    const following: Following = {
      key,
      stream: params.stream,
      owner: params.owner,
      controller: new AbortController(),
      subscriptions: new Set(),
      status: 'live',
      version: 0,
      frame: undefined,
      newest: -1,
      snapshot: undefined,
      iterator: undefined,
      dirty: false,
      notifying: false,
    };

    this.#followings.set(key, following);
    this.#unsettled += 1;
    void this.#run(following).finally(() => {
      this.#unsettled -= 1;
    });

    return following;
  }

  async #run(following: Following): Promise<void> {
    const { signal } = following.controller;

    try {
      const frames = await this.#openPort(following);

      // Left while the request was being accepted: the iterable that arrives is let go at once.
      const iterator = frames[Symbol.asyncIterator]();

      following.iterator = iterator;

      if (signal.aborted) {
        this.#stopIterator(following);

        return;
      }

      await drainIterator({
        iterator,
        signal,
        onItem: (delivered) => this.#take({ following, delivered }),
      });
      this.#settle({ following, status: 'ended' });
    } catch (caughtError) {
      // A throw after the abort is the stream obeying it, not a failure. What else a port threw is
      // untrusted and not shown: it is counted and the status says failed.
      if (!signal.aborted) {
        this.#onThrow({ kind: 'sourceErrors', thrown: caughtError });
        this.#settle({ following, status: 'failed' });
      }
    }
  }

  #openPort(following: Following): Promise<AsyncIterable<unknown>> {
    const opened =
      this.#port &&
      openFrames({
        source: { kind: 'frames', stream: following.stream },
        owner: following.owner,
        port: this.#port,
        signal: following.controller.signal,
      });

    // The handler judged this stream followable when it was joined; nothing opened is a failure.
    return opened ?? Promise.reject(new TypeError('the stream cannot be opened'));
  }

  /** Reads one frame the port delivered: it replaces the one held if it is newer, and is dropped otherwise. */
  #take(params: { following: Following; delivered: unknown }): void {
    const { following, delivered } = params;
    const decoded = decodeFrame({ frame: delivered, stream: following.stream });

    if (!decoded.ok) {
      if (decoded.unreadable) {
        this.#onThrow({ kind: 'sourceErrors', thrown: decoded.unreadable.thrown });
      }

      return;
    }

    if (decoded.frame.seq <= following.newest) return;

    following.newest = decoded.frame.seq;
    following.frame = decoded.frame;
    this.#markChanged({ following, when: 'next-turn' });
  }

  #settle(params: { following: Following; status: FrameStatus }): void {
    const { following, status } = params;

    if (following.controller.signal.aborted) return;

    following.status = status;
    this.#markChanged({ following, when: 'now' });
  }

  #leave(params: { following: Following; subscription: Subscription }): void {
    const { following, subscription } = params;

    if (!following.subscriptions.delete(subscription)) return;

    if (following.subscriptions.size > 0) return;

    this.#release(following);
  }

  /** Lets a stream go: the port is aborted and asked to stop, and the listeners and the frame held are dropped. */
  #release(following: Following): void {
    following.controller.abort();
    this.#stopIterator(following);
    following.subscriptions.clear();
    following.frame = undefined;
    following.snapshot = undefined;

    if (this.#followings.get(following.key) === following) {
      this.#followings.delete(following.key);
    }
  }

  #stopIterator(following: Following): void {
    stopIterator({ iterator: following.iterator, onThrow: this.#onThrow });
  }

  #markChanged(params: { following: Following; when: 'now' | 'next-turn' }): void {
    markChanged({ ...params, onThrow: this.#onThrow });
  }
}
