import { ATTRIBUTION_MARK } from '@sheavly/ui-runtime/attribution/attribution.constants';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import { terminalLine } from '../views/safe-lines.utils.js';
import { COMMIT_MAX_ROWS } from '../views/view-placer.constants.js';
import type { PlacedView } from '../views/view-placer.types.js';
import { instanceId } from '../views/view-placer.utils.js';
import { clipDrawn, clipRows, updatedNote } from '../views/view-rows.utils.js';
import { drawViews } from './draw-views.helper.js';
import type { DrawViews } from './react-screen.types.js';

/** The rows of one view as drawn at a width and a revision, kept while the view is shown. */
type Drawn = { rev: number; columns: number; noColor: boolean; rows: string[] };

/** What a view that cannot be drawn says: a fixed row, its owner as the runtime attributes it. */
function undrawnRow(view: ResolvedView): string {
  return `${ATTRIBUTION_MARK} ${terminalLine(attributionOf(view).owner)}: view could not be drawn`;
}

/**
 * Draws views into rows, one view at a time, so a screen asks for what it shows and no more, and
 * keeps the rows of each view it showed until the view changes or the width does: one view that
 * updates is drawn again alone. A view that cannot be drawn becomes one plain row naming its owner
 * (the owner as the runtime attributes it, escaped), never an error: drawing runs inside timers
 * and the leaving of the chat. The first failure is handed to `onFailure`, once.
 */
export class ViewsDrawing {
  readonly #draw: DrawViews;
  readonly #palette: Palette;
  readonly #onFailure: (error: unknown) => void;
  #told = false;
  #kept = new Map<string, Drawn>();

  constructor(params: {
    palette: Palette;
    draw?: DrawViews;
    onFailure?: (error: unknown) => void;
  }) {
    this.#palette = params.palette;
    this.#draw = params.draw ?? drawViews;
    this.#onFailure = params.onFailure ?? (() => undefined);
  }

  /**
   * The rows of `views` in order, in at most `max` rows: it draws views only until the rows are
   * enough, and the last row says what is left out. `runtime` is the one the views came from.
   */
  footerRows(params: {
    runtime: UiRuntime;
    views: readonly PlacedView[];
    columns: number;
    noColor: boolean;
    max: number;
  }): string[] {
    const { runtime, views, columns, noColor, max } = params;
    const kept = new Map<string, Drawn>();
    const rows: string[] = [];
    let unseen = 0;

    for (const [at, { view }] of views.entries()) {
      if (rows.length >= max) {
        unseen = views.length - at;
        break;
      }

      const id = instanceId(view);
      const held = this.#kept.get(id);
      const drawn =
        held?.rev === view.rev && held.columns === columns && held.noColor === noColor
          ? held
          : {
              rev: view.rev,
              columns,
              noColor,
              rows: this.#rowsOf({ runtime, view, columns, noColor }),
            };

      kept.set(id, drawn);
      rows.push(...drawn.rows);
    }

    this.#kept = kept;

    return clipDrawn({ rows, max, unseen });
  }

  /** One view for the scrollback: its rows (at most `COMMIT_MAX_ROWS`) and the note of how often it changed. */
  blockRows(params: {
    runtime: UiRuntime;
    placed: PlacedView;
    columns: number;
    noColor: boolean;
  }): string[] {
    const { runtime, placed, columns, noColor } = params;
    const rows = this.#rowsOf({ runtime, view: placed.view, columns, noColor });
    const block = clipRows({ rows, max: COMMIT_MAX_ROWS });
    const note = updatedNote(placed.updates);

    if (note !== '') block.push(this.#palette.paint.text.secondary(note));

    return block;
  }

  #rowsOf(params: {
    runtime: UiRuntime;
    view: ResolvedView;
    columns: number;
    noColor: boolean;
  }): string[] {
    const { runtime, view, columns, noColor } = params;

    try {
      return this.#draw({ runtime, views: [view], columns, palette: this.#palette, noColor });
    } catch (caughtError) {
      this.#tellOnce(caughtError);

      return [undrawnRow(view)];
    }
  }

  #tellOnce(caughtError: unknown): void {
    if (this.#told) return;

    this.#told = true;
    this.#onFailure(caughtError);
  }
}
