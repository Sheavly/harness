import type {
  ViewPatchEntry,
  ViewPutEntry,
  ViewsChannelEntry,
  ViewsState,
} from '@sheavly/protocol/views/views.types';
import { applyViewEntry, emptyViews, sameView } from '@sheavly/protocol/views/views.utils';
import { MAX_REPLAY_VIEW_ENTRIES, MAX_REPLAY_VIEWS } from './replay.constants.js';
import { identityOf, placeOf } from './view-place.utils.js';
import type { PlannedView, ViewsPlan } from './replay-views.types.js';

/**
 * Folds the entries of a views channel, in the order they were written, to what replay draws of
 * them: each view at its last state, where its first put stands, and how often it changed. It
 * folds with the protocol's own rule (`applyViewEntry`), so what it holds is what a client holds,
 * and keeps a view only until it is removed or the channel opens or closes again: a put after that
 * is another view, at its own place. It holds at most `MAX_REPLAY_VIEWS` views and reads at most
 * `MAX_REPLAY_VIEW_ENTRIES` entries, which bounds the work and the memory of a hostile file.
 */
export class ViewsPlanner {
  readonly #drawAt = new Map<string, PlannedView>();
  /** The views now held, by identity; one not kept for the cap is held as `undefined`. */
  readonly #held = new Map<string, PlannedView | undefined>();
  #views: ViewsState = emptyViews();
  #read = 0;
  #notDrawn = 0;
  #refused = 0;
  #truncated = false;

  /** Takes the next entry; false once the entry cap is reached, which the entry is not read for. */
  add(entry: ViewsChannelEntry): boolean {
    if (this.#read >= MAX_REPLAY_VIEW_ENTRIES) {
      this.#truncated = true;

      return false;
    }

    this.#read += 1;

    const fold = applyViewEntry({ views: this.#views, entry });

    if (!fold.ok) {
      this.#refused += 1;

      return true;
    }

    this.#views = fold.views;
    this.#track(entry);

    return true;
  }

  /** What was found, once every entry that is read has been taken. */
  plan(): ViewsPlan {
    return {
      drawAt: this.#drawAt,
      notDrawn: this.#notDrawn,
      refused: this.#refused,
      truncated: this.#truncated,
    };
  }

  #track(entry: ViewsChannelEntry): void {
    switch (entry.type) {
      case 'view_put':
        this.#put(entry);
        break;
      case 'view_patch':
        this.#change(entry);
        break;
      case 'view_removed':
        this.#held.delete(identityOf(entry));
        break;
      default:
        this.#held.clear();
    }
  }

  #put(entry: ViewPutEntry): void {
    const id = identityOf(entry);
    const record = this.#views.views.find(sameView(entry));

    if (record === undefined) return;

    if (this.#held.has(id)) {
      this.#change(entry);

      return;
    }

    const place = placeOf(entry);

    // A place already taken is a damaged file (a view removed and put again under one cursor): the
    // first view keeps it, and the later one is counted rather than overwriting it unseen.
    if (this.#drawAt.size >= MAX_REPLAY_VIEWS || this.#drawAt.has(place)) {
      this.#held.set(id, undefined);
      this.#notDrawn += 1;

      return;
    }

    const planned = { record, updates: 0 };

    this.#drawAt.set(place, planned);
    this.#held.set(id, planned);
  }

  #change(entry: ViewPutEntry | ViewPatchEntry): void {
    const planned = this.#held.get(identityOf(entry));
    const record = this.#views.views.find(sameView(entry));

    if (planned === undefined || record === undefined) return;

    planned.record = record;
    planned.updates += 1;
  }
}
