import { cursorKind, cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import type { UsageFigures } from '@sheavly/protocol/usage/usage.types';
import type { ChannelReport, CursorGap, MainRunState, ReplayEntry } from './replay.types.js';

/**
 * What one channel's entries add up to, taken one at a time in the order the file holds them: how
 * many of each `type`, where they run from and to, whether its `closed` entry is there, each
 * cursor that does not follow the one before it, how the agent's runs stand (a run started and no
 * `done` or `run_failed` after it is `open`) and, for the usage channel, the total it last said.
 * It keeps counters, never the entries, so a channel of any length costs the same memory.
 */
export class ChannelTally {
  readonly #channel: string;
  readonly #kinds: Record<string, number> = {};
  readonly #gaps: CursorGap[] = [];
  #entries = 0;
  #first: string | undefined;
  #last: string | undefined;
  #closed = false;
  #run: MainRunState = 'none';
  #outcome: RunOutcome | undefined;
  #usage: UsageFigures | undefined;

  constructor(channel: string) {
    this.#channel = channel;
  }

  /** Counts `entry`, the next of this channel. */
  add(entry: ReplayEntry): void {
    this.#entries += 1;
    this.#kinds[entry.type] = (this.#kinds[entry.type] ?? 0) + 1;
    this.#follow(entry.cursor);
    if (entry.type === 'closed') this.#closed = true;
    this.#trackRun(entry);
    if (entry.type === 'node_usage') this.#usage = entry.total;
  }

  /** The name of the channel this counts. */
  get channel(): string {
    return this.#channel;
  }

  /** Where the agent's newest run stands, as far as read. */
  get run(): MainRunState {
    return this.#run;
  }

  /** How the newest run that ended did, when one has. */
  get outcome(): RunOutcome | undefined {
    return this.#outcome;
  }

  /** The total the usage channel last said, when it said one. */
  get usage(): UsageFigures | undefined {
    return this.#usage;
  }

  /** The cursors that did not follow, in the order met. */
  get gaps(): readonly CursorGap[] {
    return this.#gaps;
  }

  /** What was counted, as one row of the summary; `outOfOrder` is the reader's, not counted here. */
  report(): Omit<ChannelReport, 'outOfOrder'> {
    return {
      channel: this.#channel,
      entries: this.#entries,
      kinds: this.#kinds,
      ...(this.#first !== undefined && { firstCursor: this.#first }),
      ...(this.#last !== undefined && { lastCursor: this.#last }),
      closed: this.#closed,
    };
  }

  /**
   * A numbered channel's next cursor is the one after the last; a counted-in-bytes channel's never
   * goes back. Anything else is filed as a gap, as the entry that broke it, never as a failure.
   */
  #follow(cursor: string): void {
    const previous = this.#last;

    this.#first ??= cursor;
    this.#last = cursor;

    if (previous === undefined) return;

    const next = cursorNumber(cursor);
    const before = cursorNumber(previous);
    const follows =
      cursorKind(cursor) === cursorKind(previous) &&
      (cursorKind(cursor) === 'sequence' ? next === before + 1 : next >= before);

    if (!follows) this.#gaps.push({ channel: this.#channel, after: previous, next: cursor });
  }

  /**
   * An agent's run starts with `run_started` and ends with `done`, which a failed run also writes
   * after `run_failed`; either one ends it (a `run_failed` alone, with no `done`, is a failed end).
   */
  #trackRun(entry: ReplayEntry): void {
    if (entry.type === 'run_started') {
      this.#run = 'open';

      return;
    }

    if (entry.type !== 'event') return;

    if (entry.event.type === 'done') {
      this.#run = 'ended';
      this.#outcome = entry.event.reason;
    } else if (entry.event.type === 'run_failed') {
      this.#run = 'ended';
      this.#outcome = 'failed';
    }
  }
}
