import type { ViewsChannelEntry } from '@sheavly/protocol/views/views.types';
import { viewBlockOf } from '../views/view-block-text.helper.js';
import { MAX_REPLAY_VIEW_ENTRIES, MAX_REPLAY_VIEWS } from './replay.constants.js';
import { placeOf } from './view-place.utils.js';
import type { PlannedView, ViewsDrawer, ViewsEnding, ViewsPlan } from './replay-views.types.js';

/**
 * Draws each view where it first appears (the entry of its first `view_put`) at the last state the
 * first pass found, with how often it changed. The later entries of a view draw nothing: it is
 * already drawn whole. A view whose first put a `--from` leaves out is not drawn.
 */
export class PlannedViews implements ViewsDrawer {
  readonly #plan: ViewsPlan;
  /** The views not yet drawn: a place is consumed by the first entry that reaches it. */
  readonly #waiting: Map<string, PlannedView>;

  constructor(plan: ViewsPlan) {
    this.#plan = plan;
    this.#waiting = new Map(plan.drawAt);
  }

  draw(entry: ViewsChannelEntry): string {
    if (entry.type !== 'view_put') return '';

    const place = placeOf(entry);
    const planned = this.#waiting.get(place);

    if (planned === undefined) return '';

    this.#waiting.delete(place);

    return `\n${viewBlockOf(planned)}\n`;
  }

  finish(): ViewsEnding {
    const { notDrawn, refused, truncated } = this.#plan;
    const lines: string[] = [];

    if (notDrawn > 0) {
      lines.push(
        `… ${String(notDrawn)} more views not drawn (at most ${String(MAX_REPLAY_VIEWS)})`,
      );
    }

    if (truncated) {
      lines.push(
        `… the views channel holds more than ${String(MAX_REPLAY_VIEW_ENTRIES)} entries: the rest is not read`,
      );
    }

    return {
      write: lines.map((line) => `\n${line}\n`).join(''),
      warn:
        refused === 0
          ? ''
          : `✗ views: ${String(refused)} entries could not be applied to the views and are not drawn\n`,
    };
  }
}
