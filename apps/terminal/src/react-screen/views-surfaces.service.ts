import type { OptionalSurface, ViewSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { SafeText } from '../render/terminal-text.types.js';
import type { StatusViews, ViewSegmentText } from '../tui/tui.types.js';
import { flashSegments, statusViewSegments } from '../tui/view-segments.utils.js';
import {
  FLASH_CELLS,
  MIN_VIEW_TEXT_CELLS,
  STATUS_VIEW_CELLS,
  STATUS_VIEWS_MAX,
} from '../views/status-views.constants.js';
import { flashText, statusViewText } from '../views/status-text.utils.js';
import { widthClassOf } from '../views/width-class.utils.js';
import { NO_STATUS_VIEWS } from './react-screen.constants.js';

type Made = {
  runtime: UiRuntime;
  statusViews: readonly ResolvedView[];
  notifications: readonly ResolvedView[];
  columns: number;
  made: StatusViews;
};

/**
 * The surfaces of a views runtime besides what `ViewPlacer` writes: which of them the chat draws,
 * and what it draws from them now. The status views become the status line's segments and the
 * newest notification its flash (the others as a count): the newest is the one placed last
 * (`placedAt`), not the one updated last. The flash lasts as long as the view does, which the host
 * ends at its ttl, so nothing here keeps time. A segment whose owner does not fit its cap is not
 * made. Made again only when a surface or the width changes (the screen asks for every frame), and
 * none once the feed is lost: nothing would ever remove what a lost feed last said.
 */
export class ViewsSurfaces {
  readonly #onFailure: (error: unknown) => void;
  readonly #drawn: readonly ViewSurface[];
  #made: Made | undefined;
  #failureTold = false;
  #lost = false;

  /**
   * `announced` are the optional surfaces the screen draws besides the transcript. `onFailure`
   * hears the first view whose text could not be made; that view has no segment.
   */
  constructor(params: {
    announced: readonly OptionalSurface[];
    onFailure?: (error: unknown) => void;
  }) {
    this.#drawn = ['transcript', ...params.announced];
    this.#onFailure = params.onFailure ?? (() => undefined);
  }

  /** Calls `listener` when any surface the chat draws changes on `runtime`. */
  subscribe(params: { runtime: UiRuntime; listener: () => void }): void {
    for (const surface of this.#drawn) {
      params.runtime.subscribeSurface({ surface, listener: params.listener });
    }
  }

  /** Whether `runtime` holds a view on any surface the chat draws. */
  hasViews(runtime: UiRuntime): boolean {
    return this.#drawn.some((surface) => runtime.views(surface).length > 0);
  }

  /**
   * Whether `runtime` holds a view on every surface `held` does: when it does not, taking it for
   * the one in use would make what it lacks read as removed.
   */
  covers(params: { runtime: UiRuntime; held: UiRuntime }): boolean {
    return this.#drawn.every(
      (surface) =>
        params.held.views(surface).length === 0 || params.runtime.views(surface).length > 0,
    );
  }

  /** The status line's view segments for a screen `columns` wide. */
  status(params: { runtime: UiRuntime; columns: number }): StatusViews {
    const { runtime, columns } = params;

    if (this.#lost) return NO_STATUS_VIEWS;

    const statusViews = runtime.views('status');
    const notifications = runtime.views('notification');
    const held = this.#made;

    if (
      held?.runtime === runtime &&
      held.statusViews === statusViews &&
      held.notifications === notifications &&
      held.columns === columns
    ) {
      return held.made;
    }

    const widthClass = widthClassOf(columns);
    const newest = notifications.at(-1);
    const flash =
      newest &&
      this.#segmentText({
        cap: FLASH_CELLS[widthClass],
        make: ({ maxCells, minCells }) =>
          flashText({ view: newest, runtime, maxCells, minCells, more: notifications.length - 1 }),
      });
    const texts = statusViews
      .slice(0, STATUS_VIEWS_MAX)
      .map((view) =>
        this.#segmentText({
          cap: STATUS_VIEW_CELLS[widthClass],
          make: ({ maxCells, minCells }) => statusViewText({ view, runtime, maxCells, minCells }),
        }),
      )
      .filter((text) => text !== undefined);
    const made = { flash: flashSegments(flash), status: statusViewSegments(texts) };

    this.#made = { runtime, statusViews, notifications, columns, made };

    return made;
  }

  /** Whether the feed is lost (`clear` was called): what the views last said may be out of date. */
  isLost(): boolean {
    return this.#lost;
  }

  /** Stops drawing what the surfaces held: the feed is lost. */
  clear(): void {
    this.#lost = true;
    this.#made = undefined;
  }

  /**
   * A view's segment text at its `cap`, none when it has none, with the way to make it again for
   * the room the status line leaves: never wider than the cap, and none when too little would stay.
   */
  #segmentText(params: {
    cap: number;
    make: (cells: { maxCells: number; minCells: number }) => SafeText | undefined;
  }): ViewSegmentText | undefined {
    const { cap, make } = params;
    const text = this.#attempt(() => make({ maxCells: cap, minCells: 0 }));

    if (text === undefined) return undefined;

    // The screen asks for every frame, so the last room's result is kept rather than made again.
    let last: { cells: number; text: SafeText | undefined } | undefined;

    return {
      text,
      cut: (cells) => {
        if (last?.cells === cells) return last.text;

        const cut = this.#attempt(() =>
          make({ maxCells: Math.min(cap, cells), minCells: MIN_VIEW_TEXT_CELLS }),
        );

        last = { cells, text: cut };

        return cut;
      },
    };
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
