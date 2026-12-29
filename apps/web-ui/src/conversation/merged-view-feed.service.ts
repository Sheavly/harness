import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ViewRecord, ViewsState } from '@sheavly/protocol/views/views.types';
import { applyViewEntry, emptyViews } from '@sheavly/protocol/views/views.utils';
import type { ViewFeed, ViewFeedEvent } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ChannelViewFeed } from '../ports/ports.types.js';
import type { PresentedPlacement } from './conversation.types.js';

type Listener = (event: ViewFeedEvent) => void;

/**
 * The one `ViewFeed` a conversation's runtime reads: the views channel's own (an extension's views)
 * and the views the page presents from the harness's own items (replies, tool calls, approvals,
 * usage), which are never written to that channel. It holds both sets, numbers every event it hands
 * on itself (so the runtime's rule that an entry at or before the snapshot's cursor is stale holds
 * across both), and answers every new listener with a snapshot of the two, so a runtime made again
 * for another width class is filled at once.
 *
 * The channel's `opened` and `closed` entries leave no views in a runtime, which would take the
 * presented ones too, so they are handed on as a snapshot that keeps them.
 */
export class MergedViewFeed implements ViewFeed {
  readonly #channel: ChannelViewFeed;
  readonly #listeners = new Set<Listener>();
  readonly #presented = new Map<string, ViewRecord>();
  #channelViews: ViewsState = emptyViews();
  #position = 0;
  #stopChannel: (() => void) | undefined;

  constructor(channel: ChannelViewFeed) {
    this.#channel = channel;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    listener(this.#snapshotEvent(0));
    this.#stopChannel ??= this.#channel.subscribe((event) => {
      this.#takeChannelEvent(event);
    });

    return () => {
      this.#listeners.delete(listener);

      if (this.#listeners.size > 0) return;

      this.#stopChannel?.();
      this.#stopChannel = undefined;
    };
  }

  /**
   * Asks the views channel for its snapshot, and answers with the one this feed holds without
   * waiting for it, so a runtime that asked is never left without one when the channel is silent
   * (a server with no views channel). A microtask later: a runtime asks while it handles an event.
   */
  requestSnapshot(): void {
    this.#channel.requestSnapshot();
    queueMicrotask(() => {
      this.#emit(this.#snapshotEvent(0));
    });
  }

  /** Puts a presented view, or replaces the one under its key, as one entry the runtime folds. */
  place(placed: PresentedPlacement): void {
    const { view, order, at } = placed;
    const held = this.#presented.get(view.key);
    const header = {
      owner: view.owner,
      key: view.key,
      surface: view.surface,
      ...(view.title !== undefined && { title: view.title }),
      ...(view.anchor !== undefined && { anchor: view.anchor }),
    };
    const rev = (held?.rev ?? 0) + 1;

    this.#presented.set(view.key, {
      ...header,
      rev,
      root: view.root,
      placedAt: held?.placedAt ?? order,
    });
    this.#emit({
      type: 'entry',
      entry: {
        channel: VIEWS_CHANNEL_NAME,
        cursor: this.#nextCursor(),
        at,
        type: 'view_put',
        order,
        ...header,
        rev,
        root: view.root,
      },
    });
  }

  /** Takes a presented view away; one that is not there is left alone. */
  withdraw(params: { key: string; at: number }): void {
    const { key, at } = params;

    if (!this.#presented.delete(key)) return;

    this.#emit({
      type: 'entry',
      entry: {
        channel: VIEWS_CHANNEL_NAME,
        cursor: this.#nextCursor(),
        at,
        type: 'view_removed',
        owner: { by: 'harness' },
        key,
        reason: 'removed',
      },
    });
  }

  #takeChannelEvent(event: ViewsFrameEvent): void {
    // The client's frames are schema-parsed already; the runtime checks them again before it folds.
    if (event.type === 'snapshot') {
      this.#channelViews = { views: [...event.snapshot.views] };
      this.#emit(this.#snapshotEvent(event.snapshot.at));

      return;
    }

    const { entry } = event;

    if (entry.type === 'opened' || entry.type === 'closed') {
      this.#channelViews = emptyViews();
      this.#emit(this.#snapshotEvent(entry.at));

      return;
    }

    const folded = applyViewEntry({ views: this.#channelViews, entry });

    // A refused entry is handed on all the same: the runtime refuses it too and asks to resync.
    if (folded.ok) this.#channelViews = folded.views;

    this.#emit({ type: 'entry', entry: { ...entry, cursor: this.#nextCursor() } });
  }

  #snapshotEvent(at: number): ViewFeedEvent {
    const presentedKeys = new Set(this.#presented.keys());
    const channelViews = this.#channelViews.views.filter(
      (view) => view.owner.by !== 'harness' || !presentedKeys.has(view.key),
    );

    return {
      type: 'snapshot',
      snapshot: {
        channel: VIEWS_CHANNEL_NAME,
        cursor: this.#nextCursor(),
        at,
        type: 'snapshot',
        views: [...channelViews, ...this.#presented.values()],
      },
    };
  }

  #nextCursor(): string {
    this.#position += 1;

    return `s${String(this.#position)}`;
  }

  #emit(event: ViewFeedEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}
