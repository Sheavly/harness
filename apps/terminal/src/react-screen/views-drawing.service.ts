import { ATTRIBUTION_MARK } from '@sheavly/ui-runtime/attribution/attribution.constants';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import { anchorLabel } from '../views/anchor-label.utils.js';
import { PANEL_SNAPSHOT_NOTE, PANELS_LOST_NOTE } from '../views/panel-list.constants.js';
import { terminalLine } from '../views/safe-lines.utils.js';
import { COMMIT_MAX_ROWS } from '../views/view-placer.constants.js';
import type { PlacedView } from '../views/view-placer.types.js';
import { instanceId } from '../views/view-placer.utils.js';
import { clipDrawn, clipRows, updatedNote } from '../views/view-rows.utils.js';
import { drawViews } from './draw-views.helper.js';
import type { DrawViews } from './react-screen.types.js';

/**
 * The rows of one view as drawn at a width, a revision and an anchor label, kept while the view is
 * shown: the label can appear or change without the view's revision changing, as the card it names
 * may be heard after the view.
 */
type Drawn = {
  rev: number;
  columns: number;
  noColor: boolean;
  label: string | undefined;
  rows: string[];
};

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
  readonly #anchorTitle: (node: NodeId) => string | undefined;
  #told = false;
  #kept = new Map<string, Drawn>();

  /**
   * `anchorTitle` is the title of the card of a node this terminal knows; a view anchored to such
   * a node is drawn under a `↳ title` row, one anchored to any other as a view with no anchor.
   */
  constructor(params: {
    palette: Palette;
    draw?: DrawViews;
    onFailure?: (error: unknown) => void;
    anchorTitle?: (node: NodeId) => string | undefined;
  }) {
    this.#anchorTitle = params.anchorTitle ?? (() => undefined);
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
      const label = this.#labelOf({ view, columns });
      const drawn =
        held?.rev === view.rev &&
        held.columns === columns &&
        held.noColor === noColor &&
        held.label === label
          ? held
          : {
              rev: view.rev,
              columns,
              noColor,
              label,
              rows: this.#rowsOf({ runtime, view, columns, noColor, label }),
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
    const label = this.#labelOf({ view: placed.view, columns });
    const rows = this.#rowsOf({ runtime, view: placed.view, columns, noColor, label });
    const block = clipRows({ rows, max: COMMIT_MAX_ROWS });
    const note = updatedNote(placed.updates);

    if (note !== '') block.push(this.#palette.paint.text.secondary(note));

    return block;
  }

  /**
   * A panel drawn on demand: its rows as `blockRows` makes them, then a dim line saying it is not
   * live, and one saying the views feed was lost when `lost`.
   */
  panelRows(params: {
    runtime: UiRuntime;
    view: ResolvedView;
    columns: number;
    noColor: boolean;
    lost: boolean;
  }): string[] {
    const block = this.blockRows({
      runtime: params.runtime,
      placed: { view: params.view, updates: 0 },
      columns: params.columns,
      noColor: params.noColor,
    });

    return [
      ...block,
      this.dim(PANEL_SNAPSHOT_NOTE),
      ...(params.lost ? [this.dim(PANELS_LOST_NOTE)] : []),
    ];
  }

  /** `text` in the dim tone of the views' notes. */
  dim(text: string): string {
    return this.#palette.paint.text.secondary(text);
  }

  /** `label` is the view's anchor label, made once by the caller (`#labelOf` cuts a line). */
  #rowsOf(params: {
    runtime: UiRuntime;
    view: ResolvedView;
    columns: number;
    noColor: boolean;
    label: string | undefined;
  }): string[] {
    const { runtime, view, columns, noColor, label } = params;
    const above = label === undefined ? [] : [this.#palette.paint.text.secondary(label)];

    try {
      return [
        ...above,
        ...this.#draw({ runtime, views: [view], columns, palette: this.#palette, noColor }),
      ];
    } catch (caughtError) {
      this.#tellOnce(caughtError);

      return [...above, undrawnRow(view)];
    }
  }

  /** The `↳ title` row of a view anchored to a node whose card this terminal knows; none otherwise. */
  #labelOf(params: { view: ResolvedView; columns: number }): string | undefined {
    const node = params.view.anchor?.node;
    const title = node === undefined ? undefined : this.#anchorTitle(node);

    return title === undefined ? undefined : anchorLabel({ title, columns: params.columns });
  }

  #tellOnce(caughtError: unknown): void {
    if (this.#told) return;

    this.#told = true;
    this.#onFailure(caughtError);
  }
}
