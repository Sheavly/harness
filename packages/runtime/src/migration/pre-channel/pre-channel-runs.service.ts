import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import { isTreeOnlyEvent } from '../../nodes/node-channel-entries.utils.js';
import { WAKE_DELIVERY_EVENTS } from './pre-channel.constants.js';
import type { RunRecord } from './pre-channel.types.js';

/**
 * Finds where the runs of a main agent begin in its stream entries. A run is the stretch from its
 * first event to its `done`: the stream has no entry that says a run started, so the first event
 * after a `done` (or the first event there is) is the start. A run whose events name the message the
 * run before it answered goes on from that prompt (a wake), as does one that names no message and
 * begins with what a woken agent is told; one that names another is a prompt of its own. The plan reads the records to join each prompt to its text, and the channel builder
 * reads the numbers to place each run's start entry, so both feed a main agent's entries to one
 * of these and count the same runs.
 */
export class RunTracker {
  readonly #records: RunRecord[] = [];
  #inRun = false;
  readonly #opened: number | undefined;
  #since: number | undefined;
  #previous: MessageId | undefined;

  /**
   * `since`: when the run before the first one (of an earlier life of the session) ended. `opened`:
   * when this life of the session opened, below which no message can be a run's prompt.
   */
  constructor(params: { since?: number | undefined; opened?: number | undefined } = {}) {
    this.#since = params.since;
    this.#opened = params.opened;
  }

  /** The runs that have started, oldest first. */
  get records(): readonly RunRecord[] {
    return this.#records;
  }

  /** How many runs have started. */
  get count(): number {
    return this.#records.length;
  }

  /** When the last run ended, or when the run before the first one did; none if no run has ended. */
  get endedAt(): number | undefined {
    return this.#since;
  }

  /** Hears an entry of the agent, in order; the number of the run it starts, or none. */
  hearAndCount(entry: LegacyStreamEntry): number | undefined {
    if (entry.kind !== 'event' || isTreeOnlyEvent(entry.event.type)) return undefined;

    if (entry.event.type === 'done') {
      if (this.#inRun) this.#since = entry.at;

      this.#inRun = false;

      return undefined;
    }

    if (this.#inRun) return undefined;

    this.#inRun = true;

    return this.#start(entry);
  }

  #start(entry: LegacyStreamEntry): number {
    const { messageId } = entry;
    const index = this.#records.length;
    const goesOn = messageId !== undefined && messageId === this.#previous;
    const woken =
      messageId === undefined &&
      entry.kind === 'event' &&
      WAKE_DELIVERY_EVENTS.includes(entry.event.type);

    this.#records.push({
      index,
      at: entry.at,
      messageId,
      since: this.#since,
      opened: this.#opened,
      cause: goesOn || woken ? 'wake' : 'prompt',
    });

    if (messageId !== undefined) this.#previous = messageId;

    return index;
  }
}
