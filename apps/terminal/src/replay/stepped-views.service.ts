import type { ViewsChannelEntry, ViewsState } from '@sheavly/protocol/views/views.types';
import { applyViewEntry, emptyViews, sameView } from '@sheavly/protocol/views/views.utils';
import { viewChangeBlockOf } from '../views/view-block-text.helper.js';
import type { ViewChange } from '../views/views.types.js';
import { MAX_REPLAY_STEP_ROWS, MAX_REPLAY_VIEW_ENTRIES } from './replay.constants.js';
import type { ViewsDrawer, ViewsEnding } from './replay-views.types.js';

/**
 * Draws every change of a view where its entry stands in the merge, as it left the view, so the
 * intermediate states a conversation wrote can be read in order. It needs no first pass: the views
 * are folded with the protocol's rule (`applyViewEntry`) as the entries come, and an entry the fold
 * refuses draws nothing and is counted. It reads at most `MAX_REPLAY_VIEW_ENTRIES` entries; the
 * ones after are not drawn, and `finish` says so. It draws at most `MAX_REPLAY_STEP_ROWS` rows:
 * once a change would pass that, it and the changes after it are only counted (they are still
 * folded, which the entry cap bounds, but not rendered), and `finish` says how many.
 */
export class SteppedViews implements ViewsDrawer {
  #views: ViewsState = emptyViews();
  #read = 0;
  #rows = 0;
  #exhausted = false;
  #notDrawn = 0;
  #refused = 0;
  #truncated = false;

  draw(entry: ViewsChannelEntry): string {
    if (this.#read >= MAX_REPLAY_VIEW_ENTRIES) {
      this.#truncated = true;

      return '';
    }

    this.#read += 1;

    const change = this.#fold(entry);

    if (change === undefined) return '';

    if (this.#exhausted) {
      this.#notDrawn += 1;

      return '';
    }

    return this.#drawWithinBudget(`\n${viewChangeBlockOf({ cursor: entry.cursor, change })}\n`);
  }

  finish(): ViewsEnding {
    const lines: string[] = [];

    if (this.#notDrawn > 0) {
      lines.push(
        `… ${String(this.#notDrawn)} more steps not drawn (at most ${String(MAX_REPLAY_STEP_ROWS)} rows)`,
      );
    }

    if (this.#truncated) {
      lines.push(
        `… the views channel holds more than ${String(MAX_REPLAY_VIEW_ENTRIES)} entries: the rest is not read`,
      );
    }

    return {
      write: lines.map((line) => `\n${line}\n`).join(''),
      warn:
        this.#refused === 0
          ? ''
          : `✗ views: ${String(this.#refused)} entries could not be applied to the views and are not drawn\n`,
    };
  }

  /** `text` if its lines fit what is left of the row budget, else nothing, and no more is drawn. */
  #drawWithinBudget(text: string): string {
    const rows = text.split('\n').length - 1;

    if (this.#rows + rows > MAX_REPLAY_STEP_ROWS) {
      this.#exhausted = true;
      this.#notDrawn += 1;

      return '';
    }

    this.#rows += rows;

    return text;
  }

  /** Folds `entry` in and says what it changed, or nothing for an entry that changed no view. */
  #fold(entry: ViewsChannelEntry): ViewChange | undefined {
    const previous = this.#views;
    const fold = applyViewEntry({ views: previous, entry });

    if (!fold.ok) {
      this.#refused += 1;

      return undefined;
    }

    this.#views = fold.views;

    if (entry.type === 'view_put' || entry.type === 'view_patch') {
      const record = this.#views.views.find(sameView(entry));

      if (record === undefined) return undefined;

      return { kind: entry.type === 'view_put' ? 'put' : 'patch', record };
    }

    if (entry.type !== 'view_removed') return undefined;

    // The view as it stood before the entry: the fold has dropped it since.
    const before = previous.views.find(sameView(entry));

    if (before === undefined) return undefined;

    return { kind: 'removed', record: before, reason: entry.reason };
  }
}
