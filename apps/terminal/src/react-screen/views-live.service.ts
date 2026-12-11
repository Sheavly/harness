import { boundLogsOf } from '@sheavly/ui-runtime/live/bound-logs.utils';
import { liveKeyOf } from '@sheavly/ui-runtime/live/live-key.utils';
import type { LiveParams, SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { LiveLinesReader } from '../views/live-lines.types.js';
import { instanceId } from '../views/view-placer.utils.js';

/** What follows one view: the requests it follows and how to stop each. */
type Following = { key: string; stops: (() => void)[] };

/**
 * Follows the nodes the logs of the footer's views are bound to, in a runtime of its own that
 * holds no views: the draw runtimes are replaced when the width class changes, and a following that
 * lived in one would start again (a gap, and the output read twice). The lines are kept here until
 * the view's block is written or dropped (`release`), so the block written is the tail the log had
 * then. At most as many nodes are followed as the runtime reads at once; a log past that says it
 * cannot be followed.
 */
export class ViewsLive {
  readonly #runtime: UiRuntime;
  readonly #onChange: () => void;
  readonly #following = new Map<string, Following>();
  readonly #requests = new WeakMap<ResolvedView, readonly LiveParams[]>();

  /** `onChange` hears that some followed source changed, at most once for each turn of the event loop. */
  constructor(params: { sources: SourcePort; onChange: () => void }) {
    this.#onChange = params.onChange;
    this.#runtime = createUiRuntime({
      // No views come through here: the runtime is only the place the sources are read in.
      feed: { subscribe: () => () => undefined, requestSnapshot: () => undefined },
      capabilities: { components: [], surfaces: [] },
      sources: params.sources,
    });
  }

  /** What a drawing reads the followed lines through. */
  readonly reader: LiveLinesReader = (params) => this.#runtime.live().snapshot(params);

  /** Whether any log of `view` is still being read: a view that is is not idle. */
  isHeld(view: ResolvedView): boolean {
    return this.#requestsOf(view).some((params) => this.#runtime.live().isLive(params));
  }

  /**
   * What changes when the lines a view shows do: a drawing of the view is kept while it is the same
   * string. Empty for a view with no bound log.
   */
  versionOf(view: ResolvedView): string {
    return this.#requestsOf(view)
      .map((params) => {
        const { status, version } = this.#runtime.live().snapshot(params);

        return `${status}:${String(version)}`;
      })
      .join(',');
  }

  /**
   * Follows the logs `views` hold, those not followed yet, and follows again a view whose logs
   * changed (another node or tail). A view that is not in `views` is not let go: that is `release`,
   * after its block is written.
   */
  follow(views: readonly ResolvedView[]): void {
    for (const view of views) {
      const requests = this.#requestsOf(view);
      const key = requests.map(liveKeyOf).join('|');
      const held = this.#following.get(instanceId(view));

      if (held?.key === key) continue;

      const stops = requests.map((params) =>
        this.#runtime.live().subscribe({ params, listener: this.#onChange }),
      );

      // Let go of the old requests after the new ones are held, so one both share is not stopped.
      held?.stops.forEach((stop) => stop());

      if (requests.length === 0) this.#following.delete(instanceId(view));
      else this.#following.set(instanceId(view), { key, stops });
    }
  }

  /** Lets go of what follows `view`: its block was written or dropped, or it is no longer shown. */
  release(view: ResolvedView): void {
    const id = instanceId(view);

    this.#following.get(id)?.stops.forEach((stop) => stop());
    this.#following.delete(id);
  }

  /** Stops every following and the runtime. */
  close(): void {
    for (const { stops } of this.#following.values()) stops.forEach((stop) => stop());

    this.#following.clear();
    this.#runtime.close();
  }

  /** The requests of the bound logs of `view`, made once for each object the runtime hands out. */
  #requestsOf(view: ResolvedView): readonly LiveParams[] {
    const known = this.#requests.get(view);

    if (known) return known;

    const requests = boundLogsOf(view.root).map(({ source, tail }) => ({
      source,
      owner: view.owner,
      ...(tail !== undefined && { tail }),
    }));

    this.#requests.set(view, requests);

    return requests;
  }
}
