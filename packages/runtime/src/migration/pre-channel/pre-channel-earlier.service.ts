import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import {
  agentNodeOf,
  closedEntry,
  runStartedEntry,
  sequenceCursor,
  updatedEntry,
} from '../../nodes/node-channel-entries.utils.js';
import { earlierEventEntry, eventWithNodeId } from './pre-channel-events.utils.js';
import { SessionForm } from './pre-channel-form.service.js';
import { agentNode, snapshotOf } from './pre-channel-nodes.utils.js';
import type { AgentNotes, TaskNodeLookup } from './pre-channel-agent.types.js';
import { RunTracker } from './pre-channel-runs.service.js';
import type { AgentPlan, FormStep, PreChannelPlan } from './pre-channel.types.js';

/** Whether an entry stores a completed message: the text of a run, which a later entry flushed. */
function isMessageItem(entry: ChannelEntry): boolean {
  const item: unknown = entry.item;

  return (
    entry.type === 'item' &&
    typeof item === 'object' &&
    item !== null &&
    'kind' in item &&
    item.kind === 'message'
  );
}

/**
 * One agent's channel as the releases before items wrote it, made from the stream entries of its
 * session: `opened`, an `updated` for each change, a `run_started` where a told run begins, an
 * `event` for each loop event, then `closed`. The old cursors (`s0`, `s1`, …) are the ones the plan
 * counted, since it feeds the same entries to the same `SessionForm` and `RunTracker`. It knows
 * which stream entry it is making entries for (`stampSeq`), so the channel it becomes can be
 * stamped from the stream's own order.
 */
export class EarlierChannel {
  readonly #node: AgentPlan;
  readonly #plan: PreChannelPlan;
  readonly #nodeOf: TaskNodeLookup;
  readonly #notes: AgentNotes;
  readonly #form = new SessionForm();
  /** Only a main agent has runs, and the plan counted them the same way. */
  readonly #tracker: RunTracker | undefined;
  #position = 0;
  #seq: number;
  #previous: number;

  constructor(params: {
    node: AgentPlan;
    plan: PreChannelPlan;
    nodeOf: TaskNodeLookup;
    notes: AgentNotes;
  }) {
    this.#node = params.node;
    this.#plan = params.plan;
    this.#nodeOf = params.nodeOf;
    this.#notes = params.notes;
    this.#tracker = params.node.parent === undefined ? new RunTracker() : undefined;
    this.#seq = params.node.firstSeq;
    this.#previous = params.node.firstSeq;
  }

  /** The `opened` entry, naming the parent's old cursor the agent was spawned at. */
  opened(): ChannelEntry {
    const { id, parent, spawnedAt } = this.#node;
    const spawned =
      parent === undefined || spawnedAt === undefined
        ? {}
        : { spawnedAt: { channel: parent, cursor: spawnedAt } };

    return {
      channel: id,
      cursor: this.#cursor(),
      at: this.#node.firstAt,
      type: 'opened',
      node: agentNodeOf(this.#node.opened),
      ...spawned,
    };
  }

  /**
   * What a stream entry adds to the channel, and whether the channel ends with it. Nothing for an
   * entry of another session, of another life of this one or that changes nothing.
   */
  hearAndMake(entry: LegacyStreamEntry): { entries: ChannelEntry[]; finished: boolean } {
    const none = { entries: [], finished: false };

    if (entry.sessionId !== this.#node.session) return none;

    if (entry.kind !== 'event' && entry.kind !== 'update') return none;

    const ruling = this.#form.hearAndAdvance(entry);

    // The entry that begins the next life closes this one, and is the next life's own.
    if (ruling?.closed === this.#node.segment) {
      this.#move(this.#node.closeSeq);

      return { entries: [this.#closed()], finished: true };
    }

    if (ruling?.segment !== this.#node.segment) return none;

    const run = this.#tracker?.hearAndCount(entry);
    const entries = [
      ...this.#runStart({ entry, run }),
      ...ruling.steps.flatMap((step) => this.#make({ entry, step })),
    ];

    if (entries.length > 0) this.#move(entry.seq);

    return { entries, finished: ruling.steps.includes('close') };
  }

  /** The `closed` entry of an agent the stream never closed: at the end of the stream. */
  closing(): ChannelEntry {
    this.#move(this.#node.closeSeq);

    return this.#closed();
  }

  /**
   * The stream `seq` an entry the transform made from what was heard last is stamped with. A message
   * is stamped where its text ended, which is the entry before the one that flushed it.
   */
  stampSeq(entry: ChannelEntry): number {
    return isMessageItem(entry) ? this.#previous : this.#seq;
  }

  #cursor(): string {
    const cursor = sequenceCursor(this.#position);

    this.#position += 1;

    return cursor;
  }

  #move(seq: number): void {
    this.#previous = this.#seq;
    this.#seq = seq;
  }

  #closed(): ChannelEntry {
    return closedEntry({ node: this.#node.closed, at: this.#node.closeAt, cursor: this.#cursor() });
  }

  #runStart(params: { entry: LegacyStreamEntry; run: number | undefined }): ChannelEntry[] {
    const { entry, run } = params;
    const decision = run === undefined ? undefined : this.#node.runs[run];

    if (!decision) return [];

    return [
      runStartedEntry({
        channel: this.#node.id,
        cursor: this.#cursor(),
        at: entry.at,
        cause: decision.cause,
        messageId: decision.messageId,
        text: decision.cause === 'prompt' ? decision.text : undefined,
      }),
    ];
  }

  #make(params: { entry: LegacyStreamEntry; step: FormStep }): ChannelEntry[] {
    const { entry, step } = params;

    if (step === 'close') return [this.#closed()];

    if (step === 'event' && entry.kind === 'event') return [this.#event(entry)];

    const info = snapshotOf(entry);

    if (step !== 'update' || !info) return [];

    const node = agentNode({
      id: this.#node.id,
      session: this.#node.session,
      parent: this.#node.parent,
      info,
      startedAt: this.#node.opened.startedAt,
      fallback: this.#plan.fallback,
      state: info.state === 'idle' ? 'idle' : 'running',
    });

    return [updatedEntry({ node, at: entry.at, position: this.#position++ })];
  }

  #event(entry: LegacyStreamEntry & { kind: 'event' }): ChannelEntry {
    const { event, unmapped } = eventWithNodeId({
      event: entry.event,
      nodeOf: this.#nodeOf,
      launcher: this.#node.id,
    });

    if (unmapped) this.#notes.noteProblem({ kind: 'task_node_unmapped' });

    return earlierEventEntry({
      channel: this.#node.id,
      cursor: this.#cursor(),
      at: entry.at,
      event,
      messageId: entry.messageId,
    });
  }
}
