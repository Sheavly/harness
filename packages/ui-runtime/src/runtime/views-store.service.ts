import { emptyViews, applyViewEntry } from '@sheavly/protocol/views/views.utils';
import type {
  ViewRecord,
  ViewsChannelEntry,
  ViewsState,
} from '@sheavly/protocol/views/views.types';
import { viewId } from './runtime-placement.utils.js';
import { readFeedEvent } from './runtime-intake.validator.js';
import { MAX_RESYNC_REQUESTS_IN_A_ROW } from './runtime.constants.js';
import type { RuntimeDiagnostics, StoreChange, SyncState } from './runtime.types.js';

function unchanged(): StoreChange {
  return { touched: [], removed: [], resync: false };
}

/** Two records of one view say the same: a validated record has a bounded size, so this is cheap. */
function sameContent(params: { a: ViewRecord; b: ViewRecord }): boolean {
  const { a, b } = params;

  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The views of a conversation as the feed says they are: one snapshot, then entries folded in by
 * the protocol's `applyViewEntry` (the one rule from entries to views). It never throws on what
 * the feed delivers: an invalid event, a refused entry or an entry while it waits for a snapshot
 * only moves a counter, and the held views stay as they were.
 *
 * A record the fold leaves alone keeps its identity, and so does a snapshot's record that says
 * what the held one said, so a caller can tell what changed by comparing objects.
 */
export class ViewsStore {
  #state: ViewsState = emptyViews();
  #awaitingSnapshot = false;
  /** The position the last snapshot covers up to: an entry at or before it is a replay. */
  #covered: number | undefined;
  /** Snapshot requests made since an entry was last applied. */
  #resyncsInARow = 0;
  #diagnostics: RuntimeDiagnostics = {
    invalidEvents: 0,
    invalidSnapshotViews: 0,
    unknownComponentViews: 0,
    unknownComponents: 0,
    refusedEntries: {},
    resyncRequests: 0,
    resyncsWithheld: 0,
    droppedWhileResyncing: 0,
    staleEntries: 0,
    snapshotRequestErrors: 0,
    listenerErrors: 0,
    sourceErrors: 0,
    errors: 0,
    actionsRefused: 0,
    actionsFailed: 0,
  };

  /** The views held, in the order they were first placed. */
  records(): readonly ViewRecord[] {
    return this.#state.views;
  }

  /** Whether the store waits for a snapshot, ignoring entries until one arrives. */
  syncState(): SyncState {
    return this.#awaitingSnapshot ? 'resyncing' : 'live';
  }

  /** Waits for a snapshot on the app's say, and counts the request it makes; the app owns the timing. */
  beginResync(): void {
    this.#awaitingSnapshot = true;
    this.#resyncsInARow = 0;
    this.#diagnostics.resyncRequests += 1;
  }

  /**
   * Counts a throw the runtime caught: only that it happened. `thrown` is taken to be dropped,
   * as its message may hold what a feed or a listener held.
   */
  countThrow(params: {
    kind: 'errors' | 'listenerErrors' | 'snapshotRequestErrors' | 'sourceErrors';
    thrown: unknown;
  }): void {
    this.#diagnostics[params.kind] += 1;
  }

  /** Counts an action the runtime refused to send or the port failed: only that it happened. */
  countAction(kind: 'refused' | 'failed'): void {
    if (kind === 'refused') this.#diagnostics.actionsRefused += 1;
    else this.#diagnostics.actionsFailed += 1;
  }

  /** Counts components of an unknown type that `resolve` degraded for a view put in the store. */
  countDegraded(count: number): void {
    this.#diagnostics.unknownComponents += count;
  }

  /** The counts of what was refused or ignored so far, as a copy. */
  diagnostics(): RuntimeDiagnostics {
    return { ...this.#diagnostics, refusedEntries: { ...this.#diagnostics.refusedEntries } };
  }

  /** Takes one event of the feed, whatever it is, and says what it changed. */
  ingest(event: unknown): StoreChange {
    const intake = readFeedEvent(event);

    if (intake.kind === 'invalid') {
      this.#diagnostics.invalidEvents += 1;

      return unchanged();
    }

    if (intake.kind === 'unknown_component') {
      this.#diagnostics.unknownComponentViews += 1;

      return unchanged();
    }

    if (intake.kind === 'snapshot') {
      this.#diagnostics.invalidSnapshotViews += intake.leftOut;
      this.#diagnostics.unknownComponentViews += intake.unknownComponentViews;

      return this.#replaceWith({ views: intake.views, covers: intake.covers });
    }

    return this.#fold({ entry: intake.entry, position: intake.position });
  }

  #fold(params: { entry: ViewsChannelEntry; position: number }): StoreChange {
    const { entry, position } = params;

    // A snapshot covers the entries up to its position; one of them is a replay, and no refusal.
    // An `opened` entry starts the channel over, so it is never one.
    if (entry.type !== 'opened' && this.#covered !== undefined && position <= this.#covered) {
      this.#diagnostics.staleEntries += 1;

      return unchanged();
    }

    // Entries after a view the store lost are no more use than the ones before: the snapshot
    // that answers the request is the next thing that makes sense.
    if (this.#awaitingSnapshot) {
      this.#diagnostics.droppedWhileResyncing += 1;

      return unchanged();
    }

    const folded = applyViewEntry({ views: this.#state, entry });

    if (folded.ok) {
      this.#resyncsInARow = 0;

      if (entry.type === 'opened') this.#covered = undefined;

      return this.#adopt(folded.views.views);
    }

    const { code, resync } = folded.refusal;
    const { refusedEntries } = this.#diagnostics;

    refusedEntries[code] = (refusedEntries[code] ?? 0) + 1;

    return resync ? this.#waitForSnapshot() : unchanged();
  }

  /**
   * Waits for the snapshot, and asks for it unless too many requests in a row brought no entry
   * that applied: a feed that answers with a snapshot that leads to the same refusal would be
   * asked for ever, so past the bound the store stays `resyncing` until `resync()` or a snapshot.
   */
  #waitForSnapshot(): StoreChange {
    this.#awaitingSnapshot = true;

    if (this.#resyncsInARow >= MAX_RESYNC_REQUESTS_IN_A_ROW) {
      this.#diagnostics.resyncsWithheld += 1;

      return unchanged();
    }

    this.#resyncsInARow += 1;
    this.#diagnostics.resyncRequests += 1;

    return { ...unchanged(), resync: true };
  }

  #replaceWith(params: { views: ViewRecord[]; covers: number | undefined }): StoreChange {
    const { views, covers } = params;

    this.#awaitingSnapshot = false;
    this.#covered = covers;

    return this.#adopt(
      views.map((view) => {
        const held = this.#state.views.find(
          ({ owner, key }) => viewId({ owner, key }) === viewId(view),
        );

        return held !== undefined && sameContent({ a: held, b: view }) ? held : view;
      }),
    );
  }

  /** Makes `next` the views held and says which of them are new or differ from the ones held. */
  #adopt(next: ViewRecord[]): StoreChange {
    const before = new Map(this.#state.views.map((view) => [viewId(view), view]));
    const touched = next.filter((view) => before.get(viewId(view)) !== view);
    const kept = new Set(next.map(viewId));
    const removed = this.#state.views.filter((view) => !kept.has(viewId(view)));

    this.#state = { views: next };

    return { touched, removed, resync: false };
  }
}
