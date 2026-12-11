import { CHUNKS_PER_TURN, MAX_LIVE_SOURCES } from './live.constants.js';
import type {
  LiveParams,
  LiveSnapshot,
  LiveSources,
  LiveStatus,
  LiveThrow,
  SourcePort,
} from './live.types.js';
import { openSource } from './live-handlers.helper.js';
import { liveKeyOf, tailLinesOf } from './live-key.utils.js';
import { LiveTail } from './live-tail.service.js';
import { yieldTurn } from './yield-turn.helper.js';

type Subscription = { listener: () => void };

/** One source being followed, shared by every subscriber that asked for the same one. */
type Following = {
  params: LiveParams;
  tail: LiveTail;
  controller: AbortController;
  subscriptions: Set<Subscription>;
  status: LiveStatus;
  version: number;
  /** Built when read and dropped when the source changes, so a read of an unchanged source is the same object. */
  snapshot: LiveSnapshot | undefined;
  /** What the source opened, kept to ask it to stop (`return`) when the last listener leaves. */
  iterator: AsyncIterator<Uint8Array> | undefined;
  /** The listeners have not been told of the latest change yet. */
  dirty: boolean;
  /** A notification is waiting for the next turn of the event loop. */
  notifying: boolean;
  /** `unavailable` only because every slot was taken: it opens when one is free. */
  capped: boolean;
};

/**
 * The live sources of one runtime: it follows a source through the port while somebody listens,
 * reads it chunk by chunk into a `LiveTail`, and asks it to stop when the last listener leaves or
 * the runtime closes. `MAX_LIVE_SOURCES` bounds the iterations opened and not yet settled, whether
 * or not anybody still listens: a source that ignores the abort and never answers keeps its slot,
 * so subscribing and leaving cannot open more than the cap. Listeners are told at most once for
 * each turn of the event loop (and when the source ends or fails), however many chunks came, and
 * after `CHUNKS_PER_TURN` chunks it yields to the event loop, so a source cannot starve the UI.
 * Nothing here throws into a caller: a failing source is a `failed` status, and a throwing
 * listener is reported to `onThrow` and the others are still called.
 */
export class LiveSourcesService implements LiveSources {
  readonly #port: SourcePort | undefined;
  readonly #onThrow: (report: LiveThrow) => void;
  readonly #followings = new Map<string, Following>();
  readonly #idle: LiveSnapshot = { status: 'idle', lines: [], version: 0 };
  readonly #unavailable: LiveSnapshot = { status: 'unavailable', lines: [], version: 0 };
  #unsettled = 0;
  #closed = false;

  constructor(params: { port?: SourcePort; onThrow: (report: LiveThrow) => void }) {
    this.#port = params.port;
    this.#onThrow = params.onThrow;
  }

  subscribe(params: { params: LiveParams; listener: () => void }): () => void {
    if (this.#closed) return () => undefined;

    const key = liveKeyOf(params.params);
    const following = this.#followings.get(key) ?? this.#follow({ params: params.params, key });
    const subscription: Subscription = { listener: params.listener };

    following.subscriptions.add(subscription);

    return () => this.#leave({ key, following, subscription });
  }

  snapshot(params: LiveParams): LiveSnapshot {
    const following = this.#followings.get(liveKeyOf(params));

    if (!following) return this.#port ? this.#idle : this.#unavailable;

    following.snapshot ??= {
      status: following.status,
      lines: following.tail.lines(),
      version: following.version,
    };

    return following.snapshot;
  }

  isLive(params: LiveParams): boolean {
    return this.#followings.get(liveKeyOf(params))?.status === 'live';
  }

  hasLive(): boolean {
    return [...this.#followings.values()].some(({ status }) => status === 'live');
  }

  /** Stops every source and drops every listener; what a port still delivers is ignored. */
  close(): void {
    this.#closed = true;

    for (const following of this.#followings.values()) {
      following.controller.abort();
      this.#stopIterator(following);
      following.subscriptions.clear();
    }

    this.#followings.clear();
  }

  #follow(params: { params: LiveParams; key: string }): Following {
    const following: Following = {
      params: params.params,
      tail: new LiveTail({ tail: tailLinesOf(params.params) }),
      controller: new AbortController(),
      subscriptions: new Set(),
      status: 'unavailable',
      version: 0,
      snapshot: undefined,
      iterator: undefined,
      dirty: false,
      notifying: false,
      capped: false,
    };

    this.#followings.set(params.key, following);
    this.#start(following);

    return following;
  }

  /** Opens the source if the port and a slot allow; otherwise it stays `unavailable`, `capped` when only the slots were short. */
  #start(following: Following): void {
    following.capped = this.#unsettled >= MAX_LIVE_SOURCES;

    const iterator = following.capped ? undefined : this.#open(following);

    if (!iterator) return;

    following.status = 'live';
    following.iterator = iterator;
    this.#unsettled += 1;
    void this.#read({ following, iterator });
  }

  #open(following: Following): AsyncIterator<Uint8Array> | undefined {
    if (!this.#port) return undefined;

    try {
      const bytes = openSource({
        source: following.params.source,
        owner: following.params.owner,
        port: this.#port,
        signal: following.controller.signal,
      });

      return bytes?.[Symbol.asyncIterator]();
    } catch (caughtError) {
      // A port that throws instead of returning an iterable is a source that cannot be followed.
      this.#onThrow({ kind: 'sourceErrors', thrown: caughtError });

      return undefined;
    }
  }

  async #read(params: {
    following: Following;
    iterator: AsyncIterator<Uint8Array>;
  }): Promise<void> {
    const { following, iterator } = params;

    try {
      await this.#drain({ following, iterator });
      following.tail.finish();
      this.#settle({ following, status: 'ended' });
    } catch (caughtError) {
      // A throw after the abort is the source obeying it, not a failure. What else a source threw
      // is untrusted and not shown: it is counted and the status says failed.
      if (!following.controller.signal.aborted) {
        this.#onThrow({ kind: 'sourceErrors', thrown: caughtError });
        this.#settle({ following, status: 'failed' });
      }
    } finally {
      this.#unsettled -= 1;
      this.#startCapped();
    }
  }

  async #drain(params: {
    following: Following;
    iterator: AsyncIterator<Uint8Array>;
  }): Promise<void> {
    const { following, iterator } = params;
    let sinceYield = 0;

    // Driven by hand, not `for await`: leaving has to ask the iterator to stop while a `next()` is
    // still pending, which a `for await` loop cannot be asked to do from outside.
    for (;;) {
      const step = await iterator.next();

      if (step.done || following.controller.signal.aborted) return;

      if (step.value instanceof Uint8Array) {
        following.tail.push(step.value);
        this.#markChanged(following);
      }

      sinceYield += 1;

      if (sinceYield >= CHUNKS_PER_TURN) {
        sinceYield = 0;
        await yieldTurn();
      }
    }
  }

  /** A slot is free: the sources that waited for one open, in the order they asked, while slots last. */
  #startCapped(): void {
    if (this.#closed) return;

    for (const following of this.#followings.values()) {
      if (this.#unsettled >= MAX_LIVE_SOURCES) return;

      if (following.capped && following.subscriptions.size > 0) {
        this.#start(following);

        if (following.status === 'live') this.#markChanged(following, 'now');
      }
    }
  }

  #settle(params: { following: Following; status: LiveStatus }): void {
    const { following, status } = params;

    if (following.controller.signal.aborted) return;

    following.status = status;
    this.#markChanged(following, 'now');
  }

  #leave(params: { key: string; following: Following; subscription: Subscription }): void {
    const { key, following, subscription } = params;

    if (!following.subscriptions.delete(subscription)) return;

    if (following.subscriptions.size > 0) return;

    following.controller.abort();
    this.#stopIterator(following);

    if (this.#followings.get(key) === following) this.#followings.delete(key);
  }

  /** Asks the source to stop; not awaited, since a source that never answers would hold the caller with it. */
  #stopIterator(following: Following): void {
    const { iterator } = following;

    if (!iterator) return;

    void Promise.resolve()
      .then(() => iterator.return?.())
      .catch((caughtError: unknown) => {
        this.#onThrow({ kind: 'sourceErrors', thrown: caughtError });
      });
  }

  /** The lines or the status changed: the listeners are told at once or, for a chunk, on the next turn. */
  #markChanged(following: Following, when: 'now' | 'next-turn' = 'next-turn'): void {
    following.version += 1;
    following.snapshot = undefined;
    following.dirty = true;

    if (when === 'now') {
      this.#notify(following);

      return;
    }

    if (following.notifying) return;

    following.notifying = true;
    void yieldTurn().then(() => {
      following.notifying = false;
      this.#notify(following);
    });
  }

  #notify(following: Following): void {
    if (!following.dirty) return;

    following.dirty = false;

    for (const subscription of [...following.subscriptions]) {
      // One listener may have removed another while it ran: a removed one is not called.
      if (!following.subscriptions.has(subscription)) continue;

      try {
        subscription.listener();
      } catch (caughtError) {
        this.#onThrow({ kind: 'listenerErrors', thrown: caughtError });
      }
    }
  }
}
