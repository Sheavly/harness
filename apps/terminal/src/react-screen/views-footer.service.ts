import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { UiRuntime, ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import { harnessColumns } from '../tui/view.utils.js';
import { terminalCatalogue } from '../views/terminal-catalogue.utils.js';
import { VIEWS_REDRAW_MS } from '../views/view-placer.constants.js';
import { ViewPlacer } from '../views/view-placer.service.js';
import { footerViewRows } from '../views/view-placer.utils.js';
import type { PlacedView } from '../views/view-placer.types.js';
import { widthClassOf } from '../views/width-class.utils.js';
import type { DrawViews, ViewsRender, ViewsSource } from './react-screen.types.js';
import { ViewsCommitQueue } from './views-commit-queue.service.js';
import { ViewsDrawing } from './views-drawing.service.js';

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
 * (`fit`); the first is kept until the second has views of its own, as an empty runtime would read
 * as every view removed.
 *
 * It only handles the runtime's resolved views; everything it draws goes through the catalogue.
 */
export class ViewsFooter implements ViewsSource {
  readonly #params: {
    feed: ViewFeed;
    columns: () => number;
    noColor: () => boolean;
    redraw: () => void;
  };
  readonly #placer: ViewPlacer;
  readonly #drawing: ViewsDrawing;
  readonly #commits: ViewsCommitQueue;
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
   * one fixed row and the first such failure is handed to `onDrawFailure`.
   */
  constructor(params: {
    feed: ViewFeed;
    now: () => number;
    columns: () => number;
    palette: Palette;
    noColor: () => boolean;
    write: (text: string) => void;
    redraw: () => void;
    draw?: DrawViews;
    onDrawFailure?: (error: unknown) => void;
  }) {
    this.#params = params;
    this.#placer = new ViewPlacer({ now: params.now });
    this.#drawing = new ViewsDrawing({
      palette: params.palette,
      ...(params.draw && { draw: params.draw }),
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

  /**
   * Makes the runtime of the width class `screen.columns` is in, when the one in use is of another.
   * The screen calls it when it is about to draw, not while it builds the frame: it subscribes to
   * the feed and can change what is shown.
   */
  fit(screen: { columns: number }): void {
    if (this.#closed) return;

    const wanted = widthClassOf(screen.columns);

    if ((this.#pending ?? this.#runtime).widthClass() === wanted) return;

    this.#pending?.close();

    const made = this.#open(screen.columns);

    this.#pending = made;

    // A feed that delivers as it is subscribed to has filled it already, before it was pending.
    if (made.views('transcript').length > 0) this.#changed(made);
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
  }

  #open(columns: number): UiRuntime {
    const runtime = createUiRuntime({
      feed: this.#params.feed,
      // No optional surface is announced: a view for one is placed on the transcript.
      capabilities: capabilitiesOf({ catalogue: terminalCatalogue }),
      widthClass: widthClassOf(columns),
    });

    runtime.subscribeSurface({ surface: 'transcript', listener: () => this.#changed(runtime) });

    return runtime;
  }

  /**
   * A surface of one of the runtimes changed. The placer follows the runtime in use; the new one
   * takes over with its first views, which are the same as the old one's (they share the feed).
   */
  #changed(runtime: UiRuntime): void {
    if (this.#closed) return;

    if (runtime === this.#pending) {
      this.#runtime.close();
      this.#runtime = runtime;
      this.#pending = undefined;
    }

    if (runtime !== this.#runtime) return;

    const gone = this.#placer.observe(runtime.views('transcript'));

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
