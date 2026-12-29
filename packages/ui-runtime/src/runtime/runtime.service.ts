import { VIEW_SURFACES } from '@sheavly/protocol/views/views.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import type { UiCapabilities, ViewSurface, WidthClass } from '../catalogue/catalogue.types.js';
import type { ActionPort, ViewActions } from '../action/action.types.js';
import type { ActionDispatcherService } from '../action/action-dispatcher.service.js';
import type { HeldView } from '../action/dispatch.types.js';
import { viewIndexOf } from '../action/view-index.utils.js';
import type { ViewIndex } from '../action/view-index.types.js';
import { FrameSourcesService } from '../frames/frame-sources.service.js';
import type { FrameSources } from '../frames/frames.types.js';
import type { LiveSources, LiveThrow, SourcePort } from '../live/live.types.js';
import type { LocalStateService } from '../local/local-state.service.js';
import type { LocalState } from '../local/local.types.js';
import { LiveSourcesService } from '../live/live-sources.service.js';
import type { MediaSessions, MediaTimers } from '../media/media.types.js';
import { MediaSessionsService } from '../media/media-sessions.service.js';
import { systemTimers } from '../media/media-timers.helper.js';
import { countUnknownComponents } from '../resolve/resolve-unknown.utils.js';
import { resolve } from '../resolve/resolve.utils.js';
import { createInteraction } from './runtime-interaction.helper.js';
import { callListeners, listenersOf, register } from './runtime-listeners.utils.js';
import { byPlacement, placeOn, viewId } from './runtime-placement.utils.js';
import { sameElements } from './same-elements.utils.js';
import type {
  ListenerRegistry,
  PendingNotification,
  ResolvedView,
  RuntimeDiagnostics,
  StoreChange,
  SyncState,
  UiRuntime,
  ViewFeed,
  ViewRef,
} from './runtime.types.js';
import { ViewsStore } from './views-store.service.js';

/**
 * The runtime of one UI: the views store behind a feed, each view resolved for the UI's
 * capabilities and width class once (a record is replaced when it changes, so it is cached by
 * the record), placed on a surface and ordered, and heard per view. The feed's callback never
 * throws: a throw while handling an event is counted and the event dropped. Each listener is
 * called on its own, so one that throws is counted and the others are still called; the state is
 * already updated when any is.
 */
export class UiRuntimeService implements UiRuntime {
  readonly #feed: ViewFeed;
  readonly #capabilities: UiCapabilities;
  readonly #widthClass: WidthClass;
  readonly #store = new ViewsStore();
  readonly #resolved = new WeakMap<ViewRecord, ResolvedView>();
  readonly #byId = new Map<string, ResolvedView>();
  readonly #indexes = new WeakMap<ResolvedView, ViewIndex>();
  /** For each held view, the unknown nodes already counted in it. */
  readonly #degradedCounted = new Map<string, number>();
  readonly #bySurface = new Map<ViewSurface, readonly ResolvedView[]>();
  readonly #viewListeners: ListenerRegistry<string> = new Map();
  readonly #surfaceListeners: ListenerRegistry<ViewSurface> = new Map();
  readonly #stateListeners: ListenerRegistry<'state'> = new Map();
  #stop: (() => void) | undefined;
  #closed = false;

  readonly #live: LiveSourcesService;
  readonly #frames: FrameSourcesService;
  readonly #media: MediaSessionsService;
  readonly #local: LocalStateService;
  readonly #actions: ActionDispatcherService;

  constructor(params: {
    feed: ViewFeed;
    capabilities: UiCapabilities;
    widthClass: WidthClass;
    sources?: SourcePort;
    actions?: ActionPort;
    timers?: MediaTimers;
  }) {
    const { feed, capabilities, widthClass, sources, actions, timers } = params;

    const onThrow = (throwParams: LiveThrow) => {
      this.#store.countThrow(throwParams);
    };

    this.#live = new LiveSourcesService({ ...(sources && { port: sources }), onThrow });
    this.#frames = new FrameSourcesService({ ...(sources && { port: sources }), onThrow });
    this.#media = new MediaSessionsService({
      recordOf: (ref) => this.#store.records().find((record) => viewId(record) === viewId(ref)),
      announced: () => this.#announcesMedia(),
      frames: this.#frames,
      port: actions,
      timers: timers ?? systemTimers(),
      count: (kind) => {
        this.#store.countAction(kind);
      },
      onThrow,
    });
    const interaction = createInteraction({
      heldViewOf: (ref) => this.#heldView(ref),
      port: actions,
      count: (kind) => {
        this.#store.countAction(kind);
      },
      countThrow: (throwParams) => {
        this.#store.countThrow(throwParams);
      },
    });

    this.#local = interaction.local;
    this.#actions = interaction.actions;
    this.#feed = feed;
    this.#capabilities = {
      components: [...capabilities.components],
      surfaces: [...capabilities.surfaces],
    };
    this.#widthClass = widthClass;

    for (const surface of VIEW_SURFACES) this.#bySurface.set(surface, []);

    // Last: a feed may deliver the snapshot before `subscribe` returns.
    this.#stop = feed.subscribe((event) => this.#take(event));
  }

  capabilities(): UiCapabilities {
    return {
      components: [...this.#capabilities.components],
      surfaces: [...this.#capabilities.surfaces],
    };
  }

  widthClass(): WidthClass {
    return this.#widthClass;
  }

  views(surface: ViewSurface): readonly ResolvedView[] {
    return this.#bySurface.get(surface) ?? [];
  }

  view(ref: ViewRef): ResolvedView | undefined {
    return this.#byId.get(viewId(ref));
  }

  resolve(node: unknown): ViewComponent {
    return resolve({ node, widthClass: this.#widthClass, media: this.#announcesMedia() });
  }

  /** Whether the UI announced `media`: its views keep a valid media component instead of its degradation. */
  #announcesMedia(): boolean {
    return this.#capabilities.components.includes('media');
  }

  subscribeView(params: { ref: ViewRef; listener: () => void }): () => void {
    if (this.#closed) return () => undefined;

    return register({
      registry: this.#viewListeners,
      key: viewId(params.ref),
      listener: params.listener,
    });
  }

  subscribeSurface(params: { surface: ViewSurface; listener: () => void }): () => void {
    if (this.#closed) return () => undefined;

    return register({
      registry: this.#surfaceListeners,
      key: params.surface,
      listener: params.listener,
    });
  }

  subscribeState(listener: () => void): () => void {
    if (this.#closed) return () => undefined;

    return register({ registry: this.#stateListeners, key: 'state', listener });
  }

  state(): SyncState {
    return this.#store.syncState();
  }

  resync(): void {
    if (this.#closed) return;

    const before = this.state();

    this.#store.beginResync();
    this.#announceState(before);

    if (!this.#closed) this.#requestSnapshot();
  }

  diagnostics(): RuntimeDiagnostics {
    return this.#store.diagnostics();
  }

  live(): LiveSources {
    return this.#live;
  }

  frames(): FrameSources {
    return this.#frames;
  }

  media(): MediaSessions {
    return this.#media;
  }

  local(): LocalState {
    return this.#local;
  }

  actions(): ViewActions {
    return this.#actions;
  }

  close(): void {
    this.#closed = true;
    this.#live.close();
    this.#media.close();
    this.#frames.close();
    this.#actions.close();
    this.#local.close();
    this.#stop?.();
    this.#stop = undefined;
    this.#viewListeners.clear();
    this.#surfaceListeners.clear();
    this.#stateListeners.clear();
  }

  /** A held view as the local state and the actions read it: its stamped owner, key and index. */
  #heldView(ref: ViewRef): HeldView | undefined {
    const view = this.#byId.get(viewId(ref));
    const index = view && this.#indexes.get(view);

    return view && index ? { owner: view.owner, key: view.key, index } : undefined;
  }

  /** The feed's callback: it never throws, whatever the event is (a getter may throw when read). */
  #take(event: unknown): void {
    if (this.#closed) return;

    try {
      this.#handle(event);
    } catch (caughtError) {
      this.#store.countThrow({ kind: 'errors', thrown: caughtError });
    }
  }

  #handle(event: unknown): void {
    const before = this.state();
    const change = this.#store.ingest(event);

    if (change.touched.length > 0 || change.removed.length > 0) this.#publish(change);

    // Before the request: a feed may answer it at once, with the snapshot, from inside it.
    this.#announceState(before);

    // A listener may have closed the runtime: nothing happens after that.
    if (change.resync && !this.#closed) this.#requestSnapshot();
  }

  #requestSnapshot(): void {
    try {
      this.#feed.requestSnapshot();
    } catch (caughtError) {
      this.#store.countThrow({ kind: 'snapshotRequestErrors', thrown: caughtError });
    }
  }

  #announceState(before: SyncState): void {
    if (this.#closed || this.state() === before) return;

    this.#call(listenersOf({ registry: this.#stateListeners, keys: ['state'] }));
  }

  #call(pending: PendingNotification[]): void {
    callListeners({
      pending,
      isClosed: () => this.#closed,
      onThrow: (thrown) => {
        this.#store.countThrow({ kind: 'listenerErrors', thrown });
      },
    });
  }

  /**
   * Counts the unknown nodes a record holds beyond those already counted for its view: a patch
   * makes a new record, so counting all of them again would count the same nodes on every patch of
   * an unrelated part. A record that holds fewer lowers what is counted for the view.
   */
  #countNewDegraded(record: ViewRecord): void {
    const nodes = countUnknownComponents(record.root);
    const id = viewId(record);

    this.#store.countDegraded(Math.max(0, nodes - (this.#degradedCounted.get(id) ?? 0)));
    this.#degradedCounted.set(id, nodes);
  }

  #resolvedOf(record: ViewRecord): ResolvedView {
    const cached = this.#resolved.get(record);

    if (cached) return cached;

    const root = resolve({
      node: record.root,
      widthClass: this.#widthClass,
      media: this.#announcesMedia(),
    });

    this.#countNewDegraded(record);

    const view: ResolvedView = {
      owner: record.owner,
      key: record.key,
      ...(record.kind !== undefined && { kind: record.kind }),
      surface: placeOn({
        declared: record.surface,
        root,
        surfaces: this.#capabilities.surfaces,
      }),
      declaredSurface: record.surface,
      ...(record.title !== undefined && { title: record.title }),
      ...(record.anchor !== undefined && { anchor: { node: record.anchor.node } }),
      ...(record.ttl !== undefined && { ttl: record.ttl }),
      rev: record.rev,
      placedAt: record.placedAt,
      root,
    };

    this.#resolved.set(record, view);
    this.#indexes.set(view, viewIndexOf({ authored: record.root, resolved: root }));

    return view;
  }

  /** Brings the resolved views and the surfaces up to date, then tells exactly who is affected. */
  #publish(change: StoreChange): void {
    const resolved = this.#store.records().map((record) => this.#resolvedOf(record));
    const changedSurfaces = this.#placeOnSurfaces(resolved);

    this.#byId.clear();

    for (const view of resolved) this.#byId.set(viewId(view), view);

    // A view that is gone is counted afresh if it is put again.
    for (const id of this.#degradedCounted.keys()) {
      if (!this.#byId.has(id)) this.#degradedCounted.delete(id);
    }

    this.#local.reconcile({ touched: change.touched, removed: change.removed });
    this.#actions.reconcile({ touched: change.touched, removed: change.removed });
    this.#media.reconcile({ touched: change.touched, removed: change.removed });

    const affected = [...change.touched, ...change.removed].map(viewId);
    const pending = [
      ...listenersOf({ registry: this.#viewListeners, keys: affected }),
      ...listenersOf({ registry: this.#surfaceListeners, keys: changedSurfaces }),
    ];

    this.#call(pending);
  }

  /** Orders the views onto their surfaces; the surfaces whose list differs from the last one. */
  #placeOnSurfaces(resolved: readonly ResolvedView[]): ViewSurface[] {
    const changed: ViewSurface[] = [];

    for (const surface of VIEW_SURFACES) {
      const next = resolved
        .filter((view) => view.surface === surface)
        .sort((a, b) => byPlacement({ a, b }));

      if (!sameElements({ a: next, b: this.views(surface) })) {
        this.#bySurface.set(surface, next);
        changed.push(surface);
      }
    }

    return changed;
  }
}
