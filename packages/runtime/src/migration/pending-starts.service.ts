import type { CallId } from '@sheavly/protocol/message/message.types';
import { MAX_PENDING_STARTS } from './migration.constants.js';
import type { Flushed, PendingStart } from './migration.types.js';

/**
 * The tool calls of one turn that started and wait for their result, and the count of turns that
 * ended in the run, which numbers a call that has no start. A turn's results come after its
 * `turn_end` and its calls come before it, so a call waits across the turn's end and is settled
 * before the next turn's first call; one that is not (a crash) is handed back as unsettled.
 * Holds at most `MAX_PENDING_STARTS` calls, each only its header, and as many sizes of result
 * stubs that name no call (anonymous): when several calls wait, such a stub cannot say which one
 * it is for, so its size waits for the flush, when the calls whose results never came are known.
 */
export class PendingStarts {
  #waiting: PendingStart[] = [];
  #sizes: number[] = [];
  #unplaced = 0;
  #turnsEnded = 0;

  /** The ordinal of the model call a call that starts now belongs to. */
  get nextTurn(): number {
    return this.#turnsEnded + 1;
  }

  /** The ordinal of the last model call that ended: the turn of a result that has no start. */
  get lastTurn(): number {
    return this.#turnsEnded;
  }

  endTurn(): void {
    this.#turnsEnded += 1;
  }

  /** A run's end (`run_started`, `done`, `closed`) counts its turns from the start. Call `drain` first: its calls are not the next run's. */
  startRun(): void {
    this.#turnsEnded = 0;
  }

  /**
   * Adds a call that started and returns the ones that leave the wait: those of an earlier turn
   * still waiting, and the oldest when the turn has more calls than the bound. Each is flushed
   * (see `drain`).
   */
  add(start: PendingStart): Flushed[] {
    const earlier: PendingStart[] = [];
    let first = this.#waiting[0];

    while (first !== undefined && first.turn < start.turn) {
      earlier.push(first);
      this.#waiting.shift();
      first = this.#waiting[0];
    }

    const flushed = this.#release(earlier);

    // The deferred stubs of an earlier turn that no earlier call is left to claim are not this turn's.
    if (earlier.length > 0) this.#discardSizes();

    this.#waiting.push(start);

    const oldest = this.#waiting.length > MAX_PENDING_STARTS ? this.#waiting.shift() : undefined;

    return oldest === undefined ? flushed : [...flushed, ...this.#release([oldest])];
  }

  /** The call that waits when it is the only one: a stub with no call can only stand for it. */
  takeOnlyWaiting(): PendingStart | undefined {
    return this.#waiting.length === 1 ? this.#waiting.shift() : undefined;
  }

  /**
   * Keeps the size of a result stub with no call, to be paired with a waiting call at the next
   * flush. False when it cannot stand for any call: none waits, or `MAX_PENDING_STARTS` sizes are
   * kept already.
   */
  defer(size: number): boolean {
    if (this.#waiting.length === 0 || this.#sizes.length >= MAX_PENDING_STARTS) return false;

    this.#sizes.push(size);

    return true;
  }

  /** How many deferred stubs a flush found no call for, since the last time this was asked. */
  takeUnplaced(): number {
    const count = this.#unplaced;

    this.#unplaced = 0;

    return count;
  }

  /** Takes the first waiting call with this id: a turn that repeats an id settles them in order. */
  take(callId: CallId): PendingStart | undefined {
    const index = this.#waiting.findIndex((start) => start.callId === callId);

    return index < 0 ? undefined : this.#waiting.splice(index, 1)[0];
  }

  /**
   * Takes every call still waiting, when a run or the channel ends. The oldest ones, as many as
   * there are deferred stubs, carry a stub's size (first in, first out): their results were large.
   * The rest never settled.
   */
  drain(): Flushed[] {
    const starts = this.#waiting;

    this.#waiting = [];

    const flushed = this.#release(starts);

    this.#discardSizes();

    return flushed;
  }

  /** Pairs the oldest deferred sizes with `starts`, in order. */
  #release(starts: PendingStart[]): Flushed[] {
    return starts.map((start) => ({ start, size: this.#sizes.shift() }));
  }

  #discardSizes(): void {
    this.#unplaced += this.#sizes.length;
    this.#sizes = [];
  }
}
