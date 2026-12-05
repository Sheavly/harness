import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { ViewHeader } from '@sheavly/protocol/views/views.types';
import { VIEW_COALESCE_MS } from './views.constants.js';
import type { LiveViewDeps, PendingChange } from './views.types.js';
import { entryCost, patchBody, putBody } from './views-entries.utils.js';
import { isBetterAsPut, mergedChange } from './views-pending.utils.js';

/**
 * One view as the registry holds it, and the timing of what is written for it. `header`, `root`
 * and `rev` are what its snapshot will say: the latest state, whether or not it is written yet
 * (`rev` is the revision of the last entry told).
 *
 * A change in a quiet period is told at once and opens a window of `VIEW_COALESCE_MS`; changes in
 * the window are merged and told when it ends, which opens the next. So it tells at most one entry
 * per window, never leaves its final state unwritten, and a caller never waits on a write. The
 * window and a notification's ttl run on the registry's `schedule`.
 */
export class LiveView {
  header: ViewHeader;
  root: ViewComponent;
  rev: number;
  readonly #deps: LiveViewDeps;
  /** Changes made since the last entry told. */
  #pending: PendingChange | undefined;
  /** The bytes the pending entry was admitted for. */
  #expected = 0;
  #endWindow: (() => void) | undefined;
  #cancelExpiry: (() => void) | undefined;

  constructor(params: {
    header: ViewHeader;
    root: ViewComponent;
    rev: number;
    deps: LiveViewDeps;
  }) {
    this.header = params.header;
    this.root = params.root;
    this.rev = params.rev;
    this.#deps = params.deps;
  }

  /** Whether an entry is owed: a change was made that is not told yet. A new change then adds no entry. */
  get isOwed(): boolean {
    return this.#pending !== undefined;
  }

  /**
   * Records `change`, merged with what is owed, and tells it now when no window is open.
   * `expected` is the bytes the entry it adds was admitted for; it is read when nothing was owed.
   */
  owe(params: { change: PendingChange; expected: number }): void {
    if (this.#pending === undefined) this.#expected = params.expected;

    this.#pending = mergedChange({ pending: this.#pending, change: params.change });

    if (this.#endWindow === undefined) this.tellOwed({ reopenWindow: true });
  }

  /**
   * Tells the entry that is owed, if any: a patch of the merged operations, or the view whole
   * when they are no better. With `reopenWindow` the window starts again from now, so what a
   * forced write (a snapshot) follows is held back as it would be after any write.
   */
  tellOwed(params: { reopenWindow: boolean }): void {
    const pending = this.#pending;

    if (!pending) return;

    this.#pending = undefined;
    this.rev += 1;

    const { header, root, rev } = this;
    const body =
      pending.kind === 'patch' && !isBetterAsPut({ ops: pending.ops, root })
        ? patchBody({ header, rev, ops: pending.ops })
        : putBody({ header, rev, root });

    this.#deps.settle({
      owner: header.owner,
      expected: this.#expected,
      actual: entryCost(body),
    });
    this.#deps.tell(body);

    if (params.reopenWindow) this.#openWindow();
  }

  /** Starts the removal of a notification at its ttl, or none when it has none; replaces the one before. */
  armExpiry(): void {
    this.#cancelExpiry?.();
    this.#cancelExpiry = undefined;

    const { surface, ttl } = this.header;

    if (surface !== 'notification' || ttl === undefined) return;

    this.#cancelExpiry = this.#deps.schedule({
      callback: () => {
        this.#cancelExpiry = undefined;
        this.#deps.expire(this);
      },
      delayMs: ttl,
    });
  }

  /** Cancels the window and the ttl. */
  cancelTimers(): void {
    this.#endWindow?.();
    this.#endWindow = undefined;
    this.#cancelExpiry?.();
    this.#cancelExpiry = undefined;
  }

  #openWindow(): void {
    this.#endWindow?.();
    this.#endWindow = this.#deps.schedule({
      callback: () => {
        this.#endWindow = undefined;
        this.tellOwed({ reopenWindow: true });
      },
      delayMs: VIEW_COALESCE_MS,
    });
  }
}
