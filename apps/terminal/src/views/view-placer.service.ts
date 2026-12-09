import { byPlacement } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { VIEW_IDLE_MS } from './view-placer.constants.js';
import type { PlacedView } from './view-placer.types.js';
import { instanceId } from './view-placer.utils.js';

/** What the placer keeps of one view while it is on the screen. */
type Instance = {
  view: ResolvedView;
  /** The revision last written to the scrollback; none yet while it is only live. */
  committedRev: number | undefined;
  /** When the terminal's clock last saw the view change (or first saw it). */
  changedAt: number;
  updates: number;
};

/**
 * Decides which transcript views are live (drawn in the footer) and which are written to the
 * scrollback now. It holds data only: what it says is a `ResolvedView` of the runtime, and drawing
 * it is the screen's. A view is written once for each revision it reaches: when it is removed, when
 * it has not changed for `idleMs`, and when the run ends or the chat is left. A view that changes
 * after that is live again and is written again by the next of those; one that is written is never
 * written twice at the same revision. Time is only read from `now` (the terminal's own clock), so
 * two terminals agree on the views they show and on what a removal writes, and differ on when a
 * quiet view or a run's end writes.
 *
 * Everything in one call is decided from what the caller gives, never from what the feed said:
 * `observe` takes the runtime's views of the transcript surface (the runtime owns validation and
 * ordering). What it holds is bounded by what the runtime hands it, which is at most
 * `MAX_VIEWS_PER_CONVERSATION` views: the runtime's intake refuses more.
 */
export class ViewPlacer {
  readonly #now: () => number;
  readonly #idleMs: number;
  readonly #instances = new Map<string, Instance>();
  #liveViews: readonly PlacedView[] | undefined = [];

  constructor(params: { now: () => number; idleMs?: number }) {
    this.#now = params.now;
    this.#idleMs = params.idleMs ?? VIEW_IDLE_MS;
  }

  /**
   * Takes the views the runtime holds now on the transcript surface and answers the views to write:
   * those that are gone, at the state they last had, unless that was already written. Call it when
   * the surface changes; a call that brings nothing new changes nothing.
   */
  observe(views: readonly ResolvedView[]): PlacedView[] {
    const present = new Set<string>();

    for (const view of views) {
      present.add(instanceId(view));
      this.#see(view);
    }

    const gone = [...this.#instances].filter(([id]) => !present.has(id));
    const written: PlacedView[] = [];

    for (const [id, instance] of gone) {
      this.#instances.delete(id);
      this.#liveViews = undefined;

      if (instance.committedRev !== instance.view.rev) {
        written.push({ view: instance.view, updates: instance.updates });
      }
    }

    return inPlacement(written);
  }

  /** The views to write because they have not changed for `idleMs`, which are then no longer live. */
  tick(): PlacedView[] {
    const now = this.#now();

    return this.#write((instance) => now - instance.changedAt >= this.#idleMs);
  }

  /** Every live view, to write: the run has ended, or the chat is being left. */
  commitLive(): PlacedView[] {
    return this.#write(() => true);
  }

  /**
   * The views drawn in the footer, in the runtime's order: those not yet written at their revision.
   * The same array until one is added, changes, is written or is removed.
   */
  live(): readonly PlacedView[] {
    this.#liveViews ??= inPlacement(
      [...this.#instances.values()]
        .filter(isLive)
        .map((instance) => ({ view: instance.view, updates: instance.updates })),
    );

    return this.#liveViews;
  }

  /**
   * How many milliseconds until the first live view is idle (0 when one already is), or `undefined`
   * with no live view: what the screen sets its one timer to, so nothing polls.
   */
  nextIdleIn(): number | undefined {
    const now = this.#now();
    let soonest: number | undefined;

    for (const instance of this.#instances.values()) {
      if (!isLive(instance)) continue;

      const left = Math.max(0, instance.changedAt + this.#idleMs - now);

      soonest = soonest === undefined ? left : Math.min(soonest, left);
    }

    return soonest;
  }

  #see(view: ResolvedView): void {
    const id = instanceId(view);
    const held = this.#instances.get(id);

    if (held === undefined) {
      this.#instances.set(id, {
        view,
        committedRev: undefined,
        changedAt: this.#now(),
        updates: 0,
      });
      this.#liveViews = undefined;

      return;
    }

    // The runtime hands the same object while a view is unchanged, so the revision is what counts.
    const changed = held.view.rev !== view.rev;

    held.view = view;

    if (!changed) return;

    held.changedAt = this.#now();
    held.updates += 1;
    this.#liveViews = undefined;
  }

  #write(due: (instance: Instance) => boolean): PlacedView[] {
    const written: PlacedView[] = [];

    for (const instance of this.#instances.values()) {
      if (!isLive(instance) || !due(instance)) continue;

      written.push({ view: instance.view, updates: instance.updates });
      instance.committedRev = instance.view.rev;
      instance.updates = 0;
      this.#liveViews = undefined;
    }

    return inPlacement(written);
  }
}

function isLive(instance: Instance): boolean {
  return instance.committedRev !== instance.view.rev;
}

function inPlacement(placed: PlacedView[]): PlacedView[] {
  return placed.sort((a, b) => byPlacement({ a: a.view, b: b.view }));
}
