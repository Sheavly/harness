import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { head } from '../../nodes/node-channel-entries.utils.js';
import { NodeIds } from '../../nodes/node-ids.service.js';
import { NODE_KIND_OF_WORK, WORK_IS_SUB_AGENT } from '../../tasks/tasks.constants.js';
import { MAX_RUN_TEXT_CHARS } from './pre-channel.constants.js';
import type {
  BuildProblem,
  PlanDraft,
  SegmentState,
  SessionFallback,
  SpawnState,
  WorkState,
} from './pre-channel.types.js';
import { agentDraftOf, workDraftOf } from './pre-channel-drafts.utils.js';
import { SessionForm } from './pre-channel-form.service.js';
import { snapshotOf } from './pre-channel-nodes.utils.js';
import { RunTracker } from './pre-channel-runs.service.js';

/** A session's lives, and the form that tells them apart. */
type Slot = { form: SessionForm; segments: SegmentState[] };

/**
 * The first pass over a conversation's stream: it hears every entry once, in order, and keeps only
 * what the channels need, which follows the number of nodes and runs and never the number of
 * entries: a node for each session (each life of it) and each command or service, minted from
 * `NodeIds` in the order they first appear; where each was spawned, counted in the entries of its
 * parent's channel of the earlier form; each main agent's runs; the text of the prompts the queue
 * says started and a run names (the text of any other is dropped as the stream passes); and how
 * many queue entries and approvals there are. What it holds follows nodes, runs and the texts of
 * the prompts runs use; the stream's own size bounds even that.
 */
export class StreamPlanner {
  readonly #fallback: SessionFallback;
  readonly #ids = new NodeIds();
  readonly #slots = new Map<string, Slot>();
  readonly #works = new Map<string, WorkState>();
  readonly #nodes: (SegmentState | WorkState)[] = [];
  readonly #queueTexts = new Map<string, string>();
  /** The prompt the queue started last: it precedes its run's entries, so one is all that waits. */
  #started: { messageId: MessageId; text: string } | undefined;
  readonly #problems = new Map<BuildProblem['kind'], number>();
  #queueEntries = 0;
  #approvals = 0;
  #lastSeq = -1;
  #lastAt = 0;

  constructor(fallback: SessionFallback) {
    this.#fallback = fallback;
  }

  /** Hears the next entry of the stream. */
  hearAndPlan(entry: StreamEntry): void {
    this.#lastSeq = entry.seq;
    this.#lastAt = entry.at;

    if (entry.kind === 'queue') this.#hearQueue(entry);
    else if (entry.kind === 'approval') this.#approvals += 1;
    else if (entry.kind === 'task') this.#hearTask(entry);
    else this.#hearSession(entry);
  }

  /** The plan, once every entry was heard. */
  finish(): PlanDraft {
    const endSeq = this.#lastSeq + 1;
    const endAt = this.#lastAt;
    const nodes = this.#nodes.map((node) =>
      'session' in node
        ? agentDraftOf({ segment: node, endSeq, endAt, fallback: this.#fallback })
        : workDraftOf({ work: node, endSeq, endAt }),
    );

    for (const node of this.#nodes) {
      if ('session' in node && !node.firstInfo) this.#note('session_without_info');
    }

    return {
      nodes,
      lanes: nodes.length + 1,
      endSeq,
      endAt,
      queueEntries: this.#queueEntries,
      approvals: this.#approvals,
      lost: nodes.filter((node) => node.closed.state === 'lost').length,
      queueTexts: this.#queueTexts,
      problems: [...this.#problems].map(([kind, count]) => ({ kind, count })),
    };
  }

  #note(kind: BuildProblem['kind']): void {
    this.#problems.set(kind, (this.#problems.get(kind) ?? 0) + 1);
  }

  #hearQueue(entry: StreamEntry): void {
    this.#queueEntries += 1;

    if (entry.kind !== 'queue' || entry.update.type !== 'prompt_started') return;

    const { messageId, text } = entry.update;

    this.#started = { messageId, text: head({ text, length: MAX_RUN_TEXT_CHARS }) };
  }

  /** Keeps the text of the prompt the queue just started, once a run names its message. */
  #keepStartedText(messageId: MessageId | undefined): void {
    if (messageId === undefined || this.#started?.messageId !== messageId) return;

    this.#queueTexts.set(messageId, this.#started.text);
  }

  #hearSession(entry: StreamEntry): void {
    const slot = this.#slotOf(entry.sessionId);
    const ruling = slot.form.hearAndAdvance(entry);

    if (!ruling) return;

    const finished = ruling.closed === undefined ? undefined : slot.segments[ruling.closed];

    // Its end was held for a `done` that did not come: it closes where it was said to end.
    if (finished) {
      finished.close = {
        seq: finished.ended?.seq ?? entry.seq,
        at: finished.ended?.at ?? entry.at,
      };
    }

    const segment =
      slot.segments[ruling.segment] ??
      this.#begin({ slot, session: entry.sessionId, seq: entry.seq, at: entry.at, entry });

    this.#absorb({ segment, entry });
    segment.steps += ruling.steps.length;

    if (ruling.steps.includes('close')) {
      segment.close = { seq: entry.seq, at: segment.ended?.info.endedAt ?? entry.at };
    }

    if (segment.tracker?.hearAndCount(entry) !== undefined) this.#keepStartedText(entry.messageId);
  }

  #slotOf(session: SessionId): Slot {
    const known = this.#slots.get(session);

    if (known) return known;

    const slot = { form: new SessionForm(), segments: [] };

    this.#slots.set(session, slot);

    return slot;
  }

  /** The life of `session` the stream is in, begun now when the stream has not named it yet. */
  #currentOf(params: { session: SessionId; seq: number; at: number }): SegmentState {
    const slot = this.#slotOf(params.session);
    const current = slot.segments.at(-1);

    if (current) return current;

    slot.form.beginFirstSegment();

    return this.#begin({ slot, ...params, entry: undefined });
  }

  #begin(params: {
    slot: Slot;
    session: SessionId;
    seq: number;
    at: number;
    entry: StreamEntry | undefined;
  }): SegmentState {
    const { slot, session, seq, at, entry } = params;
    const info = entry && snapshotOf(entry);
    const root = !info || !('parentId' in info);
    const segment: SegmentState = {
      id: this.#mint('agent'),
      session,
      index: slot.segments.length,
      lane: this.#nodes.length + 1,
      parent: undefined,
      spawn: undefined,
      firstSeq: seq,
      firstAt: at,
      firstInfo: undefined,
      latest: undefined,
      ended: undefined,
      close: undefined,
      steps: 0,
      tracker: root
        ? new RunTracker({ since: slot.segments.at(-1)?.tracker?.endedAt, opened: at })
        : undefined,
    };

    slot.segments.push(segment);
    this.#nodes.push(segment);

    return segment;
  }

  /** Takes what the entry says of the session: its snapshots, and who started it. */
  #absorb(params: { segment: SegmentState; entry: StreamEntry }): void {
    const { segment, entry } = params;
    const info = snapshotOf(entry);

    if (!info) return;

    if (entry.kind === 'update' && entry.update.type === 'session_ended') {
      segment.ended = { info, at: entry.at, seq: entry.seq };
    } else {
      segment.latest = info;
    }

    segment.firstInfo ??= info;

    if (segment.parent || !('parentId' in info) || info.parentId === segment.session) return;

    // A snapshot that names a parent says the session is a sub-agent, which has no runs of its own.
    segment.parent = this.#currentOf({ session: info.parentId, seq: entry.seq, at: entry.at });
    segment.spawn = this.#spawnOf(segment.parent);
    segment.tracker = undefined;
  }

  #hearTask(entry: StreamEntry): void {
    if (entry.kind !== 'task') return;

    const { update } = entry;
    const { task } = update;

    // The sub-agent a task of kind `agent` stands for is its session's node.
    if (WORK_IS_SUB_AGENT[task.kind]) return;

    const started = update.type === 'task_started';
    const known = this.#works.get(task.id);
    // A repeat of the same start is the same task; a task id that comes again later is another.
    const work =
      known && !(started && known.first.startedAt !== task.startedAt)
        ? known
        : this.#openWork({ entry, task });

    work.last = task;

    if (!started) work.ended = { seq: entry.seq, at: entry.at };
  }

  #openWork(params: { entry: StreamEntry; task: TaskInfo }): WorkState {
    const { entry, task } = params;
    const parent = this.#currentOf({ session: entry.sessionId, seq: entry.seq, at: entry.at });
    const work: WorkState = {
      id: this.#mint(NODE_KIND_OF_WORK[task.kind]),
      lane: this.#nodes.length + 1,
      parent,
      spawn: this.#spawnOf(parent),
      firstSeq: entry.seq,
      firstAt: entry.at,
      first: task,
      last: task,
      ended: undefined,
    };

    this.#works.set(task.id, work);
    this.#nodes.push(work);

    return work;
  }

  #spawnOf(parent: SegmentState): SpawnState {
    return { parent, steps: parent.steps, runs: parent.tracker?.count ?? 0 };
  }

  #mint(kind: string): NodeId {
    const id = this.#ids.next(kind);

    this.#ids.spend();

    return id;
  }
}
