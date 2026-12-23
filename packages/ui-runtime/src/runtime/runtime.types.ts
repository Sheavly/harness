import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type {
  ViewOwner,
  ViewRecord,
  ViewRefusalCode,
  ViewsChannelEntry,
} from '@sheavly/protocol/views/views.types';
import type { UiCapabilities, ViewSurface, WidthClass } from '../catalogue/catalogue.types.js';
import type { ViewActions } from '../action/action.types.js';
import type { FrameSources } from '../frames/frames.types.js';
import type { LiveSources } from '../live/live.types.js';
import type { LocalState } from '../local/local.types.js';
import type { MediaSessions } from '../media/media.types.js';

/**
 * What a feed delivers, as untrusted values: the views channel's snapshot, or one of its entries.
 * The runtime validates both, so a source passes on what it received and never needs to parse.
 */
export type ViewFeedEvent =
  { type: 'snapshot'; snapshot: unknown } | { type: 'entry'; entry: unknown };

/**
 * The port a UI wires from its transport (the client's views subscription, a replay, a test): this
 * package never imports the client. A source delivers the snapshot first and then every entry after
 * its cursor, in order; a channel that restarts its numbering sends an `opened` entry.
 */
export type ViewFeed = {
  /** Starts delivering events to `listener`; the returned function stops it. */
  subscribe(listener: (event: ViewFeedEvent) => void): () => void;
  /**
   * Asks the source for the snapshot again (the client's `from: snapshot`), which the runtime does
   * when an entry says its state and the writer's have parted. It answers with a snapshot event
   * followed by every entry after that snapshot's cursor: the runtime drops the entries that
   * arrive while it waits, so a source that does not replay them loses them.
   */
  requestSnapshot(): void;
};

/**
 * What a feed event is once checked against the views channel: a snapshot's valid views (how many
 * it had to leave out, and how many of those hold a component this version does not know where
 * only a core one fits, and the position of the entry it covers up to when it says one), one valid
 * entry (with its position), an event with such a component, or nothing usable. A component of an
 * unknown type where a container holds components is no refusal: it is part of a valid view.
 */
export type FeedIntake =
  | {
      kind: 'snapshot';
      views: ViewRecord[];
      leftOut: number;
      unknownComponentViews: number;
      covers: number | undefined;
    }
  | { kind: 'entry'; entry: ViewsChannelEntry; position: number }
  | { kind: 'unknown_component' }
  | { kind: 'invalid' };

/**
 * What one feed event changed in the store: the views now held that are new or differ from what
 * was held, the views no longer held, and whether the store asks for the snapshot again.
 */
export type StoreChange = {
  touched: ViewRecord[];
  removed: ViewRecord[];
  resync: boolean;
};

/** A notification: it is told that something changed and reads the runtime for what. */
export type RuntimeListener = () => void;

/** One subscription: its own object, so the same function subscribed twice is two of them. */
export type ListenerSubscription = { listener: RuntimeListener };

/** The subscriptions of a runtime under a key (a view, a surface, the sync state). */
export type ListenerRegistry<Key> = Map<Key, Set<ListenerSubscription>>;

/** A subscription to call, with the set it is in, so a caller can tell it is still there. */
export type PendingNotification = {
  subscriptions: Set<ListenerSubscription>;
  subscription: ListenerSubscription;
};

/** A view, by who owns it and its key. */
export type ViewRef = { owner: ViewOwner; key: string };

/**
 * A view as a UI draws it: its header, and its root resolved for this UI (core components only, the
 * width class applied). `surface` is where THIS UI places it, which is `declaredSurface` unless the
 * UI does not draw that surface.
 */
export type ResolvedView = {
  owner: ViewOwner;
  key: string;
  kind?: string;
  surface: ViewSurface;
  declaredSurface: ViewSurface;
  title?: string;
  /** The node whose card the writer asked to draw this view with; the runtime only carries it. */
  anchor?: NonNullable<ViewRecord['anchor']>;
  /** How long a notification stays, in milliseconds; only a notification has one. The host removes it. */
  ttl?: number;
  rev: number;
  /** The view's place in the conversation's write order, fixed by its first put. */
  placedAt: number;
  root: ViewComponent;
};

/**
 * What the runtime refused or ignored, as counts and never a value of the feed. `refusedEntries`
 * is by the fold's refusal code.
 */
export type RuntimeDiagnostics = {
  /** A feed event, entry or snapshot that is not what the views channel carries. */
  invalidEvents: number;
  /** A view of a snapshot that is not a valid view record, or a repeat of one. */
  invalidSnapshotViews: number;
  /**
   * Views of a snapshot and entries refused because a component this version does not know stood
   * where only a core one fits (a table cell, a `kv` value, an action, a `confirm`'s child): such a
   * node cannot be degraded in place. Counted apart from the invalid ones, as it is a newer
   * writer, not damage.
   */
  unknownComponentViews: number;
  /**
   * Components of a type this version does not know that a view held and `resolve` degraded
   * (their fallback, else their alt, else a marker), counted once for each view put in the store,
   * not for each draw. The unknown type never reaches the UI's code.
   */
  unknownComponents: number;
  /** Entries the fold refused, by its code. */
  refusedEntries: Partial<Record<ViewRefusalCode, number>>;
  /** Times the runtime asked its feed for the snapshot again. */
  resyncRequests: number;
  /** Refusals that wanted a snapshot after too many requests in a row brought no progress. */
  resyncsWithheld: number;
  /** Entries ignored while it waited for that snapshot. */
  droppedWhileResyncing: number;
  /** Entries the last snapshot already covers (a replay), ignored. */
  staleEntries: number;
  /** Times `requestSnapshot()` of the feed threw. */
  snapshotRequestErrors: number;
  /** Times a listener threw. */
  listenerErrors: number;
  /** Times a live source's port threw, or its iterable did while it was read (the source is `failed` or `unavailable`). */
  sourceErrors: number;
  /** Times handling a feed event threw unexpectedly, the event dropped. */
  errors: number;
  /** Actions the runtime refused to send (a confirm that was not given, an invalid form, a second click). */
  actionsRefused: number;
  /** Actions the port failed, whatever the reason; only counted, the server's text is never kept. */
  actionsFailed: number;
};

/** Whether the views held are the feed's latest word (`live`) or the runtime waits for a snapshot. */
export type SyncState = 'live' | 'resyncing';

/** What a UI builds on: the views by surface, resolved for it, with a notification per view. */
export type UiRuntime = {
  capabilities(): UiCapabilities;
  widthClass(): WidthClass;
  /**
   * The views this UI places on `surface`, ordered by `placedAt` (then by owner and key). The
   * array is the same one until something on the surface changes, so it can be a store snapshot.
   */
  views(surface: ViewSurface): readonly ResolvedView[];
  /** One view by owner and key, or `undefined` while there is none; the same object until it changes. */
  view(ref: ViewRef): ResolvedView | undefined;
  /** The resolve pipeline for any wire component, for this UI's width class. */
  resolve(node: unknown): ViewComponent;
  /**
   * Calls `listener` when that view is put, patched, replaced by a snapshot or removed, and for no
   * other view's change. It may be called before the view exists. Returns the unsubscribe.
   */
  subscribeView(params: { ref: ViewRef; listener: () => void }): () => void;
  /** Calls `listener` when any view placed on `surface` is added, changed, reordered or removed. */
  subscribeSurface(params: { surface: ViewSurface; listener: () => void }): () => void;
  /**
   * `resyncing` from a refusal that asks for the snapshot until one arrives: entries are ignored
   * meanwhile. The package has no timers, so a feed that never answers leaves it `resyncing`; the
   * app owns any timeout and calls `resync()` when its own timer fires.
   */
  state(): SyncState;
  /** Calls `listener` when `state()` changes. Same rules as the other listeners. */
  subscribeState(listener: () => void): () => void;
  /** Asks the feed for the snapshot again and enters `resyncing`; a no-op once closed. */
  resync(): void;
  diagnostics(): RuntimeDiagnostics;
  /**
   * The live data bound views follow (a `log` bound to a node): the lines of each source from the
   * port the app gave, kept as a tail. Without a port every source is `unavailable`. A UI
   * subscribes while it draws a bound log and leaves when it stops; `close()` stops them all.
   */
  live(): LiveSources;
  /**
   * The frame streams `media` components bind to: the newest frame of each stream from the port
   * the app gave (`sources.frames`), one held frame for each stream, decoded once and shared.
   * A UI subscribes while a media component is mounted and leaves when it unmounts; without a
   * port every stream is `unavailable`, and `close()` stops them all.
   */
  frames(): FrameSources;
  /**
   * The media components mounted: `mount({ view, id })` gives a session of a media component a held
   * view holds, with its newest frame, its capture state and its input (`send`, `capture`,
   * `release`). The runtime batches the input and sends it to the component's action as the
   * view's owner, keeps the keyboard out unless the user captured the component, and never
   * forwards Escape. `close()` ends every session.
   */
  media(): MediaSessions;
  /**
   * What the user changed in the components of the views held, kept per component and dropped with
   * it: the values typed into a form (a field the user edited keeps them whatever its default
   * becomes), a choice's picks, a section's state and a table's sort. Nothing here is ever sent:
   * a form's values go out only when it is submitted.
   */
  local(): LocalState;
  /**
   * Sends the actions of the views held through the port the app gave (`createUiRuntime({ actions })`)
   * and says what each component's action is doing. The owner an action is sent to is the one the
   * host stamped on the view; without a port every dispatch is refused as `no_port`. `close()`
   * aborts what is in flight.
   */
  actions(): ViewActions;
  /**
   * Stops listening to the feed and drops every listener; what the feed delivers after is ignored.
   * Called inside a notification, it stops the rest of that round.
   */
  close(): void;
};
