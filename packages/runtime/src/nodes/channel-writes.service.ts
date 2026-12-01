import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { toStoreError } from '@sheavly/core/store/store.utils';
import { notifyAll } from '../sessions/listeners.helper.js';
import type { ChannelFollowers } from './channel-followers.service.js';
import type { Begun, NodeChannelStorage } from './nodes.types.js';
import { spawnedAtOf } from './spawned-at.helper.js';

/** What `ChannelWrites` tells the writer that owns it. */
type WritesListener = {
  /** A channel takes no more entries: what it held in memory for them (open items) can go. */
  onBroken: (channel: string) => void;
  /** An entry of type `closed` was stored, or given up on: its channel is done. */
  onClosed: (channel: string) => void;
};

/**
 * The writes of a node channel writer, one after another, in the order they were queued: it
 * appends each entry to its channel's log, tells the channel's followers what the store took, and
 * leaves a channel that failed as it was, so a log is never read as whole with an entry missing.
 * The first failure is kept and told once to `onFailure`; the run goes on.
 */
export class ChannelWrites {
  readonly #storage: NodeChannelStorage;
  readonly #followers: ChannelFollowers;
  readonly #listener: WritesListener;
  /** Every write, one after another. Never rejects: a failure is told, not thrown. */
  #written: Promise<void> = Promise.resolve();
  #failure: StoreError | undefined;

  constructor(params: {
    storage: NodeChannelStorage;
    followers: ChannelFollowers;
    listener: WritesListener;
  }) {
    this.#storage = params.storage;
    this.#followers = params.followers;
    this.#listener = params.listener;
  }

  /** The first failed write, if any. The channel it was for takes no more entries. */
  get failure(): StoreError | undefined {
    return this.#failure;
  }

  /** Resolves once every entry queued so far has been written, or its write has failed. */
  settled(): Promise<void> {
    return this.#written;
  }

  /**
   * Queues `entry` for its channel; a channel that failed before takes no more. A child's `opened`
   * (`parent`) says where its parent's channel stood when it was spawned, resolved here, when the
   * write runs, and not when it was told: the writes are one chain, so every entry of the parent
   * told before it has been written or has failed, and the link names the newest the store holds,
   * never a position past it. A parent whose channel holds nothing cannot be linked to, and the
   * child is not stored.
   */
  write(params: {
    state: Begun;
    entry: ChannelEntry;
    parent?: { channel?: string; state?: Begun };
  }): void {
    const { state, parent } = params;
    // Stamped as it is told, not when the disk gets to it: the order is the order things were decided.
    const entry = this.#storage.order.stamp(params.entry);

    this.#written = this.#written.then(async () => {
      if (!state.broken) await this.#store({ state, entry, parent });

      // Stored, or given up on: either way nothing more is written to a channel that closed.
      if (entry.type === 'closed') this.#listener.onClosed(entry.channel);
    });
  }

  /**
   * Ends `channel` after the writes queued so far, for an entry that could not be made (an event
   * JSON cannot carry, an item that cannot be stored): what was told before it is stored first.
   */
  breakAfterQueued(params: { channel: string; state: Begun; error: unknown }): void {
    this.#written = this.#written.then(() => {
      this.#break(params);
    });
  }

  /** Reports `caughtError` as the writer's first failure, once. */
  fail(caughtError: unknown): void {
    if (this.#failure) return;

    this.#failure = toStoreError({
      error: caughtError,
      message: 'Could not store a node’s channel',
    });

    if (this.#storage.onFailure) {
      // Like a listener: a throw must not reject `#written`, which every later write chains on.
      notifyAll({ listeners: [this.#storage.onFailure], value: this.#failure });
    }
  }

  /** Appends `entry` and tells the channel's followers; a failure marks the channel, never throws. */
  async #store(params: {
    state: Begun;
    entry: ChannelEntry;
    parent?: { channel?: string; state?: Begun } | undefined;
  }): Promise<void> {
    const { state, entry, parent } = params;

    try {
      const stored = { ...entry, ...spawnedAtOf(parent) };

      await this.#storage.log(entry.channel).append(stored);
      state.stored = entry.cursor;
      this.#followers.tell({
        channel: entry.channel,
        event: { type: 'stored', entry: stored, ordinal: state.written },
      });
      state.written += 1;
    } catch (caughtError) {
      this.#break({ channel: entry.channel, state, error: caughtError });
    }
  }

  /** `channel` takes no more entries: its followers are told, and the failure is reported once. */
  #break(params: { channel: string; state: Begun; error: unknown }): void {
    const { channel, state, error } = params;

    state.broken = true;
    this.#listener.onBroken(channel);
    this.#followers.tell({ channel, event: { type: 'failed' } });
    this.fail(error);
  }
}
