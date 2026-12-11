import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView, UiRuntime, ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import type { StatusViews } from '../tui/tui.types.js';
import { harnessColumns } from '../tui/view.utils.js';
import { PANELS_LOST_NOTE } from '../views/panel-list.constants.js';
import { listPanels, panelsInOrder, pickPanel } from '../views/panel-list.utils.js';
import { ANNOUNCED_SURFACES } from '../views/status-views.constants.js';
import { terminalCatalogue } from '../views/terminal-catalogue.utils.js';
import { VIEWS_REDRAW_MS } from '../views/view-placer.constants.js';
import { ViewPlacer } from '../views/view-placer.service.js';
import { footerViewRows, instanceId } from '../views/view-placer.utils.js';
import type { PlacedView } from '../views/view-placer.types.js';
import { widthClassOf } from '../views/width-class.utils.js';
import type { DrawViews, ViewsRender, ViewsSource } from './react-screen.types.js';
import { ViewsCommitQueue } from './views-commit-queue.service.js';
import { ViewsDrawing } from './views-drawing.service.js';
import { ViewsLive } from './views-live.service.js';
import { ViewsSurfaces } from './views-surfaces.service.js';

/**
 * The chat's live views: it follows a conversation's views through the UI runtime, keeps the
 * transcript views that are live in the footer (`rows`) and writes each one to the scrollback
 * (`write`) when the `ViewPlacer` says so: when it is removed, when it is idle, and on `commitLive`.
 *
 * Time and redraws go through one timer, which fires for the sooner of the redraw interval (the
 * updates since the last draw are drawn together, `VIEWS_REDRAW_MS` at most apart), the first idle
 * view and the writing owed. What is to be written waits in a `ViewsCommitQueue` and is written on
 * that timer, within the rows a tick is given; `commitLive` and `close` write it at once, within
 * the same rows. A removed view leaves the footer at once. The footer keeps the most rows its views
 * have taken while any is live, so it does not jump as a view changes. The runtime's width class is
 * fixed when it is made, so a screen that crosses a class gets a second runtime on the same feed
 * (`fit`); the first is kept, and observed, until the second holds a view on every surface the
 * first does, as a runtime that lacks one would read as its views removed. The status views are not
 * live views: they are never written to the scrollback and have no idle, they are the status
 * line's segments (`status`), drawn on the same timer as the rest. The panel views are not drawn
 * as they change either: `listPanels` and `showPanel` answer `/views`.
 *
 * It only handles the runtime's resolved views; everything it draws goes through the catalogue.
 */
export class ViewsFooter implements ViewsSource {
  readonly #params: {
    feed: ViewFeed;
    columns: () => number;
    noColor: () => boolean;
    redraw: () => void;
    accept?: (views: readonly ResolvedView[]) => readonly ResolvedView[];
  };
  readonly #announced: readonly OptionalSurface[];
  readonly #placer: ViewPlacer;
  readonly #drawing: ViewsDrawing;
  readonly #commits: ViewsCommitQueue;
  readonly #surfaces: ViewsSurfaces;
  readonly #live: ViewsLive | undefined;
  #runtime: UiRuntime;
  /** The runtime made for a new width class, until its views arrive. */
  #pending: UiRuntime | undefined;
  #shown: readonly PlacedView[] = [];
  /** The most rows the footer has given the views since one was last live. */
  #held = 0;
  #dirty = false;
  #timer: NodeJS.Timeout | undefined;
  #closed = false;

  /**
   * Starts following `feed` at once. `columns` is the screen's width, `write` takes the text of a
   * view written to the scrollback (rows ending with a line break), `redraw` asks the screen to
   * draw. `draw` is how views become rows, the catalogue's by default; a view it cannot draw is
   * one fixed row and the first such failure is handed to `onDrawFailure`. `anchorTitle` gives the
   * title of the card of a node this terminal has heard: a view anchored to it has a `↳` row of it.
   * `surfaces` are the optional surfaces the screen draws and announces (`ANNOUNCED_SURFACES` by
   * default): a view for any other is placed on the transcript. `accept` picks, of the transcript's
   * views, the ones the placer follows (all by default). `sources` is where the output of the
   * nodes the logs of the views are bound to comes from: with it the footer follows them (see
   * `ViewsLive`) for as long as a view is live and until its block is written, and a view whose
   * source is being read is not idle; without it a bound log shows the name of its node.
   */
  constructor(params: {
    feed: ViewFeed;
    sources?: SourcePort;
    now: () => number;
    columns: () => number;
    palette: Palette;
    noColor: () => boolean;
    write: (text: string) => void;
    redraw: () => void;
    surfaces?: readonly OptionalSurface[];
    accept?: (views: readonly ResolvedView[]) => readonly ResolvedView[];
    draw?: DrawViews;
    onDrawFailure?: (error: unknown) => void;
    anchorTitle?: (node: NodeId) => string | undefined;
  }) {
    this.#params = params;
    this.#announced = params.surfaces ?? ANNOUNCED_SURFACES;

    const live =
      params.sources &&
      new ViewsLive({ sources: params.sources, onChange: () => this.#liveChanged() });

    this.#live = live;
    this.#placer = new ViewPlacer({
      now: params.now,
      ...(live && { held: (view: ResolvedView) => live.isHeld(view) }),
    });
    this.#drawing = new ViewsDrawing({
      palette: params.palette,
      ...(live && { live: { reader: live.reader, versionOf: (view) => live.versionOf(view) } }),
      ...(params.anchorTitle && { anchorTitle: params.anchorTitle }),
      ...(params.draw && { draw: params.draw }),
      ...(params.onDrawFailure && { onFailure: params.onDrawFailure }),
    });
    this.#surfaces = new ViewsSurfaces({
      announced: this.#announced,
      ...(params.onDrawFailure && { onFailure: params.onDrawFailure }),
    });
    this.#commits = new ViewsCommitQueue({
      rowsOf: (placed) =>
        this.#drawing.blockRows({
          runtime: this.#pending ?? this.#runtime,
          placed,
          columns: harnessColumns(params.columns()),
          noColor: params.noColor(),
        }),
      write: params.write,
      onDone: ({ view }) => this.#letGo(view),
    });
    this.#runtime = this.#open(params.columns());
    this.#changed(this.#runtime);
  }

  /** The footer's rows for a screen of this size: what `ReactView` asks while it builds a frame. */
  readonly rows: ViewsRender = ({ columns, rows }) => {
    const cap = footerViewRows(rows);
    const drawn =
      this.#shown.length === 0
        ? []
        : this.#drawing.footerRows({
            runtime: this.#pending ?? this.#runtime,
            views: this.#shown,
            columns,
            noColor: this.#params.noColor(),
            max: cap,
          });

    if (drawn.length === 0) return [];

    this.#held = Math.min(cap, Math.max(this.#held, drawn.length));

    return [...drawn, ...Array.from({ length: this.#held - drawn.length }, () => '')];
  };

  /** The status line's segments of the status views, for a screen `columns` wide. */
  status(screen: { columns: number }): StatusViews {
    return this.#surfaces.status({ runtime: this.#runtime, columns: screen.columns });
  }

  /** The panels, numbered in the order they were put: what `/views` prints. */
  listPanels(): string {
    const list = listPanels(this.#panels());

    return this.#surfaces.isLost() ? `${list}\n${this.#drawing.dim(PANELS_LOST_NOTE)}` : list;
  }

  /**
   * The panel `target` names (a number, a key or `<extension>/<key>`) drawn as it is now, as text
   * to print, or a line saying why there is none. It is a snapshot: the panel is not followed.
   */
  showPanel(target: string): string {
    const picked = pickPanel({ panels: this.#panels(), target });

    if ('said' in picked) return picked.said;

    return this.#drawing
      .panelRows({
        runtime: this.#pending ?? this.#runtime,
        view: picked.view,
        columns: harnessColumns(this.#params.columns()),
        noColor: this.#params.noColor(),
        lost: this.#surfaces.isLost(),
      })
      .join('\n');
  }

  /**
   * The feed is lost: what the status views last said is no longer drawn, as nothing will remove
   * it. What is live in the footer stays, to be written when it is idle or the run ends.
   */
  feedLost(): void {
    if (this.#closed) return;

    this.#surfaces.clear();
    this.#params.redraw();
  }

  /**
   * Makes the runtime of the width class `screen.columns` is in, when the one in use is of another.
   * The screen calls it when it is about to draw, not while it builds the frame: it subscribes to
   * the feed and can change what is shown. The classic screen calls it inside the render it is
   * asked for, which is safe: a change only calls `redraw`, which asks the screen to draw again,
   * and pi-tui defers that request and merges it into one draw.
   */
  fit(screen: { columns: number }): void {
    if (this.#closed) return;

    const wanted = widthClassOf(screen.columns);

    if ((this.#pending ?? this.#runtime).widthClass() === wanted) return;

    this.#pending?.close();

    const made = this.#open(screen.columns);

    this.#pending = made;

    // A feed that delivers as it is subscribed to has filled it already, before it was pending.
    // On any surface drawn; `#changed` takes it over only once it covers the old runtime's.
    if (this.#surfaces.hasViews(made)) this.#changed(made);
  }

  /** Writes every live view to the scrollback: the run ended. */
  commitLive(): void {
    if (this.#closed) return;

    this.#commits.add(this.#placer.commitLive());
    this.#commits.flush();
    this.#flush();
    this.#arm();
  }

  /** Writes what is live, stops following the views and releases the timer. */
  close(): void {
    if (this.#closed) return;

    this.commitLive();
    this.#closed = true;
    this.#clearTimer();
    this.#pending?.close();
    this.#runtime.close();
    this.#live?.close();
  }

  /**
   * Some followed source changed: the lines of a view are drawn again on the next redraw (the same
   * timer as any change, so a flood costs one draw for each interval), and a view whose source
   * ended is counted quiet from now. A redraw that is owed already needs nothing more, and the
   * timer asks the placer about its holds when it fires, so the placer is asked once for each
   * interval, not once for each change of each source.
   */
  #liveChanged(): void {
    if (this.#closed || this.#dirty) return;

    this.#placer.refreshHolds();
    this.#dirty = true;
    this.#arm();
  }

  /**
   * Lets go of what followed `view` once its block was written or dropped, unless the view is
   * live again (a later revision), which still needs it.
   */
  #letGo(view: ResolvedView): void {
    const id = instanceId(view);

    if (this.#placer.live().some((placed) => instanceId(placed.view) === id)) return;

    this.#live?.release(view);
  }

  /** The panels of the runtime the views are taken from: a pending one is empty until its feed has filled it. */
  #panels(): ResolvedView[] {
    return panelsInOrder(this.#runtime.views('panel'));
  }

  #open(columns: number): UiRuntime {
    const runtime = createUiRuntime({
      feed: this.#params.feed,
      // Only the surfaces this chat draws are announced: a view for another is placed on the transcript.
      capabilities: capabilitiesOf({
        catalogue: terminalCatalogue,
        surfaces: this.#announced,
      }),
      widthClass: widthClassOf(columns),
    });

    this.#surfaces.subscribe({ runtime, listener: () => this.#changed(runtime) });

    return runtime;
  }

  /**
   * A surface of one of the runtimes changed. The placer follows the runtime in use; the new one
   * takes over once it holds a view on every surface the old one does (they share the feed), so
   * no view reads as removed. Until then the old one stays in use and observed: it keeps working.
   */
  #changed(runtime: UiRuntime): void {
    if (this.#closed) return;

    if (runtime === this.#pending) {
      if (!this.#surfaces.covers({ runtime, held: this.#runtime })) return;

      this.#runtime.close();
      this.#runtime = runtime;
      this.#pending = undefined;
    }

    if (runtime !== this.#runtime) return;

    const transcript = runtime.views('transcript');
    const gone = this.#placer.observe(this.#params.accept?.(transcript) ?? transcript);

    // Before the gone views are queued: one that is queued is let go of once its block is written.
    this.#live?.follow(this.#placer.live().map(({ view }) => view));
    this.#commits.add(gone);

    if (gone.length > 0) {
      this.#flush();
      this.#arm();

      return;
    }

    if (this.#dirty) return;

    this.#dirty = true;
    this.#arm();
  }

  /** Takes the placer's live views as what the footer shows and asks the screen to draw. */
  #flush(): void {
    this.#dirty = false;
    this.#shown = this.#placer.live();

    if (this.#shown.length === 0) this.#held = 0;

    this.#params.redraw();
  }

  /** Sets the one timer to the sooner of the redraw or writing owed and the first idle view; none when neither. */
  #arm(): void {
    this.#clearTimer();

    const idle = this.#placer.nextIdleIn();
    const redraw = this.#dirty || this.#commits.waiting ? VIEWS_REDRAW_MS : undefined;
    const due = [idle, redraw].filter((delay) => delay !== undefined);

    if (due.length === 0 || this.#closed) return;

    this.#timer = setTimeout(() => this.#fire(), Math.min(...due));
    this.#timer.unref();
  }

  #fire(): void {
    this.#timer = undefined;

    const idle = this.#placer.tick();

    this.#commits.add(idle);
    this.#commits.flush();

    if (this.#dirty || idle.length > 0) this.#flush();

    this.#arm();
  }

  #clearTimer(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
