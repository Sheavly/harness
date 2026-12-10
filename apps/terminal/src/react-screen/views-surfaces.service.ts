import type { ViewSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { SafeText } from '../render/terminal-text.types.js';
import type { StatusViews } from '../tui/tui.types.js';
import { statusViewSegments } from '../tui/view-segments.utils.js';
import {
  ANNOUNCED_SURFACES,
  STATUS_VIEW_CELLS,
  STATUS_VIEWS_MAX,
} from '../views/status-views.constants.js';
import { statusViewText } from '../views/status-text.utils.js';
import { widthClassOf } from '../views/width-class.utils.js';
import { NO_STATUS_VIEWS } from './react-screen.constants.js';

/** The surfaces the chat draws: the transcript and each one it announces. */
const DRAWN_SURFACES: readonly ViewSurface[] = ['transcript', ...ANNOUNCED_SURFACES];

type Made = {
  runtime: UiRuntime;
  statusViews: readonly ResolvedView[];
  columns: number;
  made: StatusViews;
};

/**
 * The surfaces of a views runtime besides what `ViewPlacer` writes: which of them the chat draws,
 * and what it draws from them now. The status views become the status line's segments. A segment
 * whose owner does not fit its cap is not made. Made again only when a surface or the width
 * changes (the screen asks for every frame), and none once the feed is lost: nothing would ever
 * remove what a lost feed last said.
 */
export class ViewsSurfaces {
  readonly #onFailure: (error: unknown) => void;
  #made: Made | undefined;
  #failureTold = false;
  #lost = false;

  /** `onFailure` hears the first view whose text could not be made; that view has no segment. */
  constructor(params: { onFailure?: (error: unknown) => void } = {}) {
    this.#onFailure = params.onFailure ?? (() => undefined);
  }

  /** Calls `listener` when any surface the chat draws changes on `runtime`. */
  subscribe(params: { runtime: UiRuntime; listener: () => void }): void {
    for (const surface of DRAWN_SURFACES) {
      params.runtime.subscribeSurface({ surface, listener: params.listener });
    }
  }

  /** Whether `runtime` holds a view on any surface the chat draws. */
  hasViews(runtime: UiRuntime): boolean {
    return DRAWN_SURFACES.some((surface) => runtime.views(surface).length > 0);
  }

  /**
   * Whether `runtime` holds a view on every surface `held` does: when it does not, taking it for
   * the one in use would make what it lacks read as removed.
   */
  covers(params: { runtime: UiRuntime; held: UiRuntime }): boolean {
    return DRAWN_SURFACES.every(
      (surface) =>
        params.held.views(surface).length === 0 || params.runtime.views(surface).length > 0,
    );
  }

  /** The status line's view segments for a screen `columns` wide. */
  status(params: { runtime: UiRuntime; columns: number }): StatusViews {
    const { runtime, columns } = params;

    if (this.#lost) return NO_STATUS_VIEWS;

    const statusViews = runtime.views('status');
    const held = this.#made;

    if (held?.runtime === runtime && held.statusViews === statusViews && held.columns === columns) {
      return held.made;
    }

    const widthClass = widthClassOf(columns);
    const texts = statusViews
      .slice(0, STATUS_VIEWS_MAX)
      .map((view) =>
        this.#attempt(() =>
          statusViewText({ view, runtime, maxCells: STATUS_VIEW_CELLS[widthClass] }),
        ),
      )
      .filter((text) => text !== undefined);
    const made = { status: statusViewSegments(texts) };

    this.#made = { runtime, statusViews, columns, made };

    return made;
  }

  /** Stops drawing what the surfaces held: the feed is lost. */
  clear(): void {
    this.#lost = true;
    this.#made = undefined;
  }

  /** The text `make` makes, or none when it throws (a hostile view): the first such failure is told. */
  #attempt(make: () => SafeText | undefined): SafeText | undefined {
    try {
      return make();
    } catch (caughtError) {
      if (!this.#failureTold) {
        this.#failureTold = true;
        this.#onFailure(caughtError);
      }

      return undefined;
    }
  }
}
