import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { cursorKind } from '@sheavly/protocol/channel/channel.utils';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import { DROP_REASONS } from '../migration.constants.js';
import type { DropReason } from '../migration.types.js';
import { FAILURE_PROBLEMS } from './pre-channel.constants.js';
import type { BuildProblem, FailureProblem, PreChannelPlan } from './pre-channel.types.js';
import type { ChannelCount, PreChannelReport } from './pre-channel-report.types.js';

const isFailure = (kind: BuildProblem['kind']): kind is FailureProblem =>
  (FAILURE_PROBLEMS as readonly string[]).includes(kind);

/** What a channel's cursors look like for the kind of channel it is: the tree and agents number, work counts bytes. */
const cursorKindOf = (kind: string) =>
  kind === 'command' || kind === 'service' ? 'byte' : 'sequence';

/**
 * Collects what the builders find and checks every channel as it is read: the verifier. It sees
 * each entry a builder yields and compares it with what the channel must be (it opens first and an
 * agent's or a work node's ends with `closed`, the tree's does not, every cursor is the next one and
 * of the right kind, `order` rises, and a count the plan expected is the count yielded). A channel
 * that is not what it must be fails with a `PreChannelError`, so the store refuses the set: and the
 * last channel to be read checks the whole before it ends, so nothing is created on a failure the
 * report holds. It keeps counts and kinds only, never what an entry says.
 */
export class PreChannelReporter {
  readonly #problems = new Map<BuildProblem['kind'], number>();
  readonly #channels: ChannelCount[] = [];
  readonly #dropped: Record<DropReason, number> = {
    invalid_event: 0,
    unplaced_stub: 0,
    text_stub: 0,
    reasoning_stub: 0,
    item_refused: 0,
  };
  readonly #plan: PreChannelPlan;
  readonly #skippedByType: Readonly<Record<string, number>>;
  #finished = 0;

  /** `found` are the problems the first pass counted, `skippedByType` the entries its reader skipped. */
  constructor(params: {
    plan: PreChannelPlan;
    found: readonly BuildProblem[];
    skippedByType: Readonly<Record<string, number>>;
  }) {
    this.#plan = params.plan;
    this.#skippedByType = params.skippedByType;

    for (const { kind, count } of params.found) this.noteProblem({ kind, count });
  }

  /** Counts a problem `count` times. */
  noteProblem(params: { kind: BuildProblem['kind']; count?: number }): void {
    const { kind, count = 1 } = params;

    this.#problems.set(kind, (this.#problems.get(kind) ?? 0) + count);
  }

  /** Adds what a transform left out of an agent channel. */
  noteDropped(dropped: Readonly<Record<DropReason, number>>): void {
    let total = 0;

    for (const reason of DROP_REASONS) {
      this.#dropped[reason] += dropped[reason];
      total += dropped[reason];
    }

    if (total > 0) this.noteProblem({ kind: 'dropped_entries', count: total });
  }

  /**
   * `entries` of channel `channel` (a `kind` of `tree`, `agent`, `command` or `service`), checked as
   * they pass. `expected` is how many the plan says there are, when it says. `last` is true for the
   * channel the store reads last: when it ends, the whole set is checked.
   */
  async *watchChannel(params: {
    channel: string;
    kind: string;
    entries: AsyncIterable<ChannelEntry> | Iterable<ChannelEntry>;
    expected?: number;
    last: boolean;
  }): AsyncGenerator<ChannelEntry> {
    const { channel, kind, entries, expected, last } = params;
    const count: ChannelCount = { channel, kind, expected, written: 0 };
    let lastType = '';
    let lastOrder = -1;

    this.#channels.push(count);

    try {
      for await (const entry of entries) {
        this.#checkEntry({ entry, count, lastType, lastOrder });
        lastType = entry.type;
        lastOrder = typeof entry.order === 'number' ? entry.order : lastOrder;
        count.written += 1;
        yield entry;
      }

      this.#checkEnd({ count, lastType });
      this.#finished += 1;

      if (last) this.#verify();
    } catch (caughtError) {
      if (caughtError instanceof PreChannelError) this.noteProblem({ kind: caughtError.reason });

      throw caughtError;
    }
  }

  /** What was found so far; complete once every channel was read to its end. */
  view(): PreChannelReport {
    const total = this.#plan.nodes.length + 1;
    const complete = this.#finished === total;
    const problems = [...this.#problems].map(([kind, count]) => ({ kind, count }));
    const pending: BuildProblem[] = complete
      ? []
      : [{ kind: 'incomplete', count: total - this.#finished }];
    const count = (kind: BuildProblem['kind']) => this.#problems.get(kind) ?? 0;

    return {
      ok: complete && !problems.some(({ kind }) => isFailure(kind)),
      complete,
      channels: this.#channels.map((each) => ({ ...each })),
      lostNodes: this.#plan.lost,
      unjoinedPrompts: count('unjoined_prompt'),
      windowJoined: this.#plan.windowJoined,
      unmapped: count('spawn_unmapped'),
      unreadable: count('stream_unreadable') + count('history_unreadable'),
      approvalsOmitted: this.#plan.approvals,
      dropped: { ...this.#dropped },
      skippedByType: { ...this.#skippedByType },
      problems: [...problems, ...pending],
    };
  }

  #checkEntry(params: {
    entry: ChannelEntry;
    count: ChannelCount;
    lastType: string;
    lastOrder: number;
  }): void {
    const { entry, count, lastType, lastOrder } = params;
    const kind = cursorKindOf(count.kind);
    const first = count.written === 0;
    const wrongCursor =
      cursorKind(entry.cursor) !== kind ||
      (kind === 'sequence' && entry.cursor !== `s${String(count.written)}`);
    const broken =
      entry.channel !== count.channel ||
      wrongCursor ||
      lastType === 'closed' ||
      (first ? entry.type !== 'opened' : entry.type === 'opened') ||
      typeof entry.order !== 'number' ||
      entry.order <= lastOrder;

    if (broken) throw new PreChannelError({ reason: 'channel_mismatch', channel: count.channel });
  }

  #checkEnd(params: { count: ChannelCount; lastType: string }): void {
    const { count, lastType } = params;
    const closes = count.kind !== 'tree';
    const wrongEnd = closes ? lastType !== 'closed' : lastType === 'closed' || count.written === 0;
    const wrongCount = count.expected !== undefined && count.expected !== count.written;

    if (wrongEnd || wrongCount) {
      throw new PreChannelError({ reason: 'channel_mismatch', channel: count.channel });
    }
  }

  /** The whole set, when its last channel ends: every channel was read, and no failure was found. */
  #verify(): void {
    const failure = [...this.#problems.keys()].find(isFailure);

    if (this.#finished !== this.#plan.nodes.length + 1) {
      throw new PreChannelError({ reason: 'incomplete' });
    }

    if (failure) throw new PreChannelError({ reason: failure });
  }
}
