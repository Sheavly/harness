import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import { isTreeOnlyEvent } from '../../nodes/node-channel-entries.utils.js';
import type { FormRuling, FormStep } from './pre-channel.types.js';

/** A snapshot's parts that a node shows: a change in any is an `updated` entry, none is a repeat. */
const keyOf = (info: SessionInfo): string =>
  JSON.stringify([
    info.state,
    info.title,
    info.status,
    info.modelId,
    info.effort,
    info.lastOutcome,
  ]);

/** Whether `entry` only says something about a session that is over: its end, its release, a late message. */
const isTail = (entry: LegacyStreamEntry): boolean =>
  entry.kind === 'update' &&
  (entry.update.type === 'session_ended' ||
    entry.update.type === 'session_released' ||
    entry.update.type === 'session_message');

const isDone = (entry: LegacyStreamEntry): boolean =>
  entry.kind === 'event' && entry.event.type === 'done';

/**
 * How one session's stream entries become the entries of its agent channel as the releases before
 * items wrote it (`opened`, `updated`, `event`, `closed`), and where its lives begin and end. The
 * plan and the channel builder both feed a session's entries to one of these, so they agree on
 * which entry is which step and on every old cursor, which is what a child's `spawnedAt` names.
 *
 * A session that ended and then appears again (a conversation closed and reopened restores its main
 * session under the same id) is a new life, a new `segment`: the reopen makes a new node for it
 * too. A session's end is held until the run's `done` that follows it, as the channel writer does,
 * so the `done` is the last event before `closed`. Entries are fed in `seq` order.
 */
export class SessionForm {
  #segment = -1;
  #pending = false;
  #closed = false;
  /** True from the start of a life until the entry that started it was heard. */
  #fresh = false;
  #key: string | undefined;

  /**
   * Starts the first life of a session an entry names before it has entries of its own (a parent
   * a child refers to). Does nothing when it has begun.
   */
  beginFirstSegment(): void {
    if (this.#segment >= 0) return;

    this.#begin();
    this.#fresh = false;
  }

  /**
   * What `entry`, an event or an update of the session, adds: to which life, as which steps. None
   * for an entry that says nothing more of a session that is over. `closed` names the life the
   * entry finishes when it is the first of the next one.
   */
  hearAndAdvance(entry: LegacyStreamEntry): FormRuling | undefined {
    if (this.#segment < 0) this.#begin();
    else if (this.#pending || this.#closed) return this.#afterEnd(entry);

    return this.#within(entry);
  }

  /** The segment still waiting for its `closed` entry when the stream ends, if any. */
  get closing(): number | undefined {
    return this.#pending ? this.#segment : undefined;
  }

  #afterEnd(entry: LegacyStreamEntry): FormRuling | undefined {
    if (this.#pending && isDone(entry)) {
      this.#pending = false;
      this.#closed = true;

      return { segment: this.#segment, started: false, steps: ['event', 'close'] };
    }

    if (isTail(entry)) return undefined;

    const closed = this.#pending ? this.#segment : undefined;

    this.#begin();

    const ruling = this.#within(entry);

    return closed === undefined ? ruling : { ...ruling, closed };
  }

  #begin(): void {
    this.#segment += 1;
    this.#pending = false;
    this.#closed = false;
    this.#fresh = true;
    this.#key = undefined;
  }

  #within(entry: LegacyStreamEntry): FormRuling {
    const started = this.#fresh;

    this.#fresh = false;

    return { segment: this.#segment, started, steps: this.#stepsOf({ entry, started }) };
  }

  #stepsOf(params: { entry: LegacyStreamEntry; started: boolean }): FormStep[] {
    const { entry, started } = params;

    if (entry.kind === 'event') return isTreeOnlyEvent(entry.event.type) ? [] : ['event'];

    if (entry.kind !== 'update') return [];

    const { update } = entry;

    if (update.type === 'session_ended') {
      this.#pending = true;

      return [];
    }

    if (update.type === 'session_released' || update.type === 'session_message') return [];

    const key = keyOf(update.session);
    const changed = key !== this.#key;

    this.#key = key;

    return changed && !started ? ['update'] : [];
  }
}
