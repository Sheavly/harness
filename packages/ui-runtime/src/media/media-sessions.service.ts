import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import type { ActionPort } from '../action/action.types.js';
import type { FrameSources } from '../frames/frames.types.js';
import type { LiveThrow } from '../live/live.types.js';
import { viewId } from '../runtime/runtime-placement.utils.js';
import type { ViewRef } from '../runtime/runtime.types.js';
import { MAX_MEDIA_SESSIONS } from './media.constants.js';
import type { MediaSession, MediaSessions, MediaTimers } from './media.types.js';
import { MediaSessionService } from './media-session.service.js';
import { mediaOf } from './media-spec.utils.js';

/** What the sessions of a runtime are wired to: the held views, the frames, the action port and the time. */
type SessionsWiring = {
  recordOf: (ref: ViewRef) => ViewRecord | undefined;
  /** Whether the runtime's UI announced the `media` component (its capabilities hold it). */
  announced: () => boolean;
  frames: FrameSources;
  port: ActionPort | undefined;
  timers: MediaTimers;
  count: (kind: 'refused' | 'failed') => void;
  onThrow: (report: LiveThrow) => void;
};

/**
 * The media components mounted in one runtime. A session lives from `mount` until the UI disposes
 * it or the view takes the component away: `reconcile` is told what the store changed and ends
 * the sessions of a view that was removed and refreshes those of a view that changed, and `close`
 * ends them all. At most `MAX_MEDIA_SESSIONS` are mounted at once, so a view that holds many media
 * components cannot open as many streams and queues.
 */
export class MediaSessionsService implements MediaSessions {
  /** By view, so a change to one view reaches its sessions only. */
  readonly #byView = new Map<string, Set<MediaSessionService>>();
  readonly #wiring: SessionsWiring;
  #count = 0;
  #closed = false;

  constructor(wiring: SessionsWiring) {
    this.#wiring = wiring;
  }

  mount(params: { view: ViewRef; id: ComponentId }): MediaSession | undefined {
    const { view, id } = params;
    const record = this.#wiring.recordOf(view);

    // A UI that did not announce `media` has the view degraded: no input path may exist for it.
    if (
      this.#closed ||
      !this.#wiring.announced() ||
      record === undefined ||
      this.#count >= MAX_MEDIA_SESSIONS
    ) {
      return undefined;
    }

    const media = mediaOf({ root: record.root, id });

    if (media === undefined) return undefined;

    // A stream the view's owner may not follow (another extension's, a harness view's, no port) is
    // not a live view of anything: no session, so no input goes to the owner's action for it.
    const followable = this.#wiring.frames.snapshot({
      stream: media.source.stream,
      owner: record.owner,
    });

    if (followable.status === 'unavailable') return undefined;

    const key = viewId(view);
    const held = this.#byView.get(key) ?? new Set<MediaSessionService>();
    const session: MediaSessionService = new MediaSessionService({
      record,
      media,
      deps: {
        ...this.#wiring,
        view,
        id,
        onEnd: () => this.#forget({ key, session }),
      },
    });

    held.add(session);
    this.#byView.set(key, held);
    this.#count += 1;

    return session;
  }

  /** The store changed these views: a removed view's sessions end, a changed view's are refreshed. */
  reconcile(params: { touched: readonly ViewRef[]; removed: readonly ViewRef[] }): void {
    for (const view of params.removed) {
      for (const session of [...(this.#byView.get(viewId(view)) ?? [])]) session.dispose();
    }

    for (const view of params.touched) {
      for (const session of [...(this.#byView.get(viewId(view)) ?? [])]) session.refresh();
    }
  }

  /** Ends every session; what a port still delivers goes nowhere. */
  close(): void {
    this.#closed = true;

    for (const held of [...this.#byView.values()]) {
      for (const session of [...held]) session.dispose();
    }
  }

  #forget(params: { key: string; session: MediaSessionService }): void {
    const held = this.#byView.get(params.key);

    if (!held?.delete(params.session)) return;

    this.#count -= 1;

    if (held.size === 0) this.#byView.delete(params.key);
  }
}
