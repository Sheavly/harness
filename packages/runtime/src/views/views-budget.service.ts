import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { sameOwner } from '@sheavly/protocol/views/views.utils';
import type { OwnerSpent, ViewsLimits } from './views.types.js';

/**
 * What each owner has written to one conversation, against its limits: entries and bytes, counted
 * on the entries actually written (after coalescing), so many changes in a window cost one. A
 * change is admitted before it is written (`admit`, with the size it expects) and settled when
 * it is (`settle`, with the size it had), so a refusal reaches the caller who made the change and
 * the count ends on what was written. A reopened conversation starts from what its stored
 * entries add up to, so reopening is no way past a limit.
 */
export class ViewBudgets {
  readonly #limits: ViewsLimits;
  #spent: OwnerSpent[];

  constructor(params: { limits: ViewsLimits; spent?: readonly OwnerSpent[] }) {
    this.#limits = params.limits;
    this.#spent = [...(params.spent ?? [])];
  }

  /** What `owner` has used so far: zero when it has written nothing. */
  spentBy(owner: ViewOwner): { entries: number; bytes: number } {
    const isOwner = sameOwner(owner);
    const held = this.#spent.find((each) => isOwner(each.owner));

    return { entries: held?.entries ?? 0, bytes: held?.bytes ?? 0 };
  }

  /**
   * Counts one more entry of about `bytes` for `owner`, unless that would pass a limit: then
   * nothing is counted and it is false. The limits are inclusive: an owner may write exactly its
   * limit, and the next entry is refused.
   */
  admit(params: { owner: ViewOwner; bytes: number }): boolean {
    const { owner, bytes } = params;
    const spent = this.spentBy(owner);

    if (spent.entries + 1 > this.#limits.ownerEntries) return false;

    if (spent.bytes + bytes > this.#limits.ownerBytes) return false;

    this.#record({ owner, entries: 1, bytes });

    return true;
  }

  /** Counts an entry that must be written whatever the limits say (a removal), of `bytes`. */
  spend(params: { owner: ViewOwner; bytes: number }): void {
    this.#record({ owner: params.owner, entries: 1, bytes: params.bytes });
  }

  /** Corrects what `admit` expected to what the entry written had: the entry count stands. */
  settle(params: { owner: ViewOwner; expected: number; actual: number }): void {
    this.#record({
      owner: params.owner,
      entries: 0,
      bytes: params.actual - params.expected,
    });
  }

  #record(params: { owner: ViewOwner; entries: number; bytes: number }): void {
    const { owner, entries, bytes } = params;
    const isOwner = sameOwner(owner);
    const held = this.#spent.find((each) => isOwner(each.owner));

    if (!held) {
      this.#spent.push({ owner, entries, bytes });

      return;
    }

    held.entries += entries;
    held.bytes += bytes;
  }
}
