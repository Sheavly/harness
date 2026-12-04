import {
  DEFAULT_COLUMNS,
  PLAIN_QUIET_MS,
  PLAIN_STEP_PERCENT,
  REDRAW_MS,
  REWRITE_LINE,
  SHOW_AFTER_MS,
} from './migrate.constants.js';
import {
  barLine,
  finalLine,
  overallPercent,
  placeLabel,
  plainLine,
  startLine,
} from './migrate-lines.utils.js';
import type { MigrationDeps, MigrationPlace, ReportedMigration } from './migrate.types.js';
import { percentOf } from './progress-bar.utils.js';

/**
 * What one conversation's migration shows on stderr while it runs. On a terminal one line is
 * redrawn in place about four times a second from the latest status (so the spinner turns between
 * the server's answers) and cleared at the end. Without one, no redraws: a line when the work
 * starts, then one at each 10% step of the channels written (every 30 seconds while the server is
 * still planning and there is no total), so a log stays short. Nothing is shown until the server
 * has reported work running for `SHOW_AFTER_MS`, so a conversation that only needed a look costs
 * no line. `finish` ends it.
 */
export class MigrationProgress {
  private readonly startedAt: number;
  private latest: ReportedMigration | undefined;
  private shown = false;
  private frame = 0;
  private stopRedraw: (() => void) | undefined;
  private lastStep = 0;
  private lastLineAt: number;

  constructor(
    private readonly options: {
      place: MigrationPlace;
      /** How many conversations of the run are finished before this one. */
      finishedBefore: number;
      write: (text: string) => void;
      environment: Pick<MigrationDeps, 'stderrIsTerminal' | 'columns' | 'now' | 'repeat'>;
    },
  ) {
    this.startedAt = options.environment.now();
    this.lastLineAt = this.startedAt;
  }

  /** Takes the server's latest status: the first one that says it runs starts what is shown. */
  update(status: ReportedMigration): void {
    this.latest = status;

    if (status.state !== 'running') return;

    // A conversation the server only has to look at reports running for a moment: it shows nothing.
    if (this.elapsed() < SHOW_AFTER_MS) return;

    if (this.options.environment.stderrIsTerminal) this.drawOnTerminal();
    else this.writePlain(status);
  }

  /**
   * Ends what was shown: a terminal's line is cleared, and `text` (what the conversation came to)
   * is written as its last line when it did work, so a conversation that only needed a look
   * leaves nothing behind.
   */
  finish(text: string | undefined): void {
    this.stopRedraw?.();
    this.stopRedraw = undefined;

    if (this.shown && this.options.environment.stderrIsTerminal) {
      this.options.write(REWRITE_LINE);
    }

    if (text === undefined) return;

    this.options.write(`${finalLine({ label: this.label(), text, elapsedMs: this.elapsed() })}\n`);
  }

  private label(): string {
    return placeLabel(this.options.place);
  }

  private elapsed(): number {
    return this.options.environment.now() - this.startedAt;
  }

  private drawOnTerminal(): void {
    if (this.shown) return;

    this.shown = true;
    this.draw();
    this.stopRedraw = this.options.environment.repeat({ ms: REDRAW_MS, tick: () => this.draw() });
  }

  private draw(): void {
    const { latest } = this;

    if (latest?.state !== 'running') return;

    const { place, finishedBefore } = this.options;
    const line = barLine({
      label: this.label(),
      status: latest,
      elapsedMs: this.elapsed(),
      frame: this.frame,
      // Asked at each redraw: the terminal may have been resized since the last one.
      columns: this.options.environment.columns() ?? DEFAULT_COLUMNS,
      ...(place.count > 1
        ? { overall: overallPercent({ finished: finishedBefore, count: place.count }) }
        : {}),
    });

    this.frame += 1;
    this.options.write(`${REWRITE_LINE}${line}`);
  }

  private writePlain(status: Extract<ReportedMigration, { state: 'running' }>): void {
    const { now } = this.options.environment;

    if (!this.shown) {
      this.shown = true;
      this.lastLineAt = now();
      this.options.write(`${startLine(this.label())}\n`);

      return;
    }

    if (!this.isDue(status)) return;

    this.lastLineAt = now();
    this.options.write(
      `${plainLine({ label: this.label(), status, elapsedMs: this.elapsed() })}\n`,
    );
  }

  /** Whether a plain line is due: the percent passed a new step, or, with no total, 30 s went by. */
  private isDue(status: Extract<ReportedMigration, { state: 'running' }>): boolean {
    const { total } = status;

    if (total === undefined) {
      return this.options.environment.now() - this.lastLineAt >= PLAIN_QUIET_MS;
    }

    const step =
      Math.floor(percentOf({ done: status.done, total }) / PLAIN_STEP_PERCENT) * PLAIN_STEP_PERCENT;

    if (step <= this.lastStep) return false;

    this.lastStep = step;

    return true;
  }
}
