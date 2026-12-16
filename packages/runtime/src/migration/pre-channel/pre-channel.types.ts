import type { RunStartCause } from '@sheavly/protocol/channel/channel.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunOutcome, SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { NodeRecord, NodeState, ReleasedSession } from '../../nodes/nodes.types.js';
import type { FAILURE_PROBLEMS, WARNING_PROBLEMS } from './pre-channel.constants.js';
import type { RunTracker } from './pre-channel-runs.service.js';

/** A problem that makes the migrated transcript wrong: the set must not be created. */
export type FailureProblem = (typeof FAILURE_PROBLEMS)[number];

/** A problem that only leaves something optional out. */
export type WarningProblem = (typeof WARNING_PROBLEMS)[number];

/** A problem found while building: its kind and how many times, never what it was about. */
export type BuildProblem = { kind: FailureProblem | WarningProblem; count: number };

/**
 * What the builders read a conversation stored before the channel layout from. Both sources are
 * factories, because the builders read each more than once (a first pass for the plan, then one
 * pass for each channel that needs the stream) and never hold either whole. A factory returns a
 * fresh iterable on every call; the store's `entries(id).read()` and `history({ id }).read()` are
 * such sources, wrapped to the entry (`LegacyStreamEntry`, `HistoryRecord`) they yield.
 */
export type PreChannelSources = {
  /** The conversation's index entry: its title and model stand in for a session that never carried its own. */
  conversation: Pick<StoredConversation, 'title' | 'modelId' | 'effort'>;
  /** The combined stream, `seq` order, as the store's legacy-aware reader yields it. */
  stream: () => AsyncIterable<LegacyStreamEntry>;
  /**
   * How many entries the stream's reader left out as of no use to the migration, once a whole pass
   * of `stream` has been read; the plan's pass is that. Counted, never judged: a source whose
   * reader skips nothing gives none.
   */
  skippedEntries?: (() => number) | undefined;
  /**
   * The same entries by the label the reader named each by (an event type, `(other)`), at most
   * 20 labels, for the report: which kinds were left out says whether one was needed. Read once,
   * right after the plan's pass.
   */
  skippedByType?: (() => Readonly<Record<string, number>>) | undefined;
  /** The main session's history, `seq` order: where a prompt's text is kept. */
  history: () => AsyncIterable<HistoryRecord>;
  /** Mints the id of a new item: a random one by default, a counter in a test that wants the same output twice. */
  mintItemId?: (() => ItemId) | undefined;
};

/** One run of a main agent, as the stream shows it: what the plan keeps of it to join a prompt. */
export type RunRecord = {
  index: number;
  /** The `at` of the run's first event. */
  at: number;
  /** The user message the run's events carry; none in a stream that predates message ids. */
  messageId: MessageId | undefined;
  /** When the run before it ended (its `done`), or the earlier life's end; none for the first. */
  since: number | undefined;
  /** When this life of the session opened (its first stream entry); none when the tracker was not told. */
  opened: number | undefined;
  /**
   * `wake` when the run goes on from the message the run before it answered, or names no message and
   * begins with what a woken agent is told; else a prompt.
   */
  cause: RunStartCause;
};

/** What a run's `run_started` entry says. A prompt's has its text; a wake's has none. */
export type RunDecision =
  { cause: 'wake'; messageId: MessageId } | { cause: 'prompt'; messageId: MessageId; text: string };

/** Where a child was spawned in its parent's channel, counted in entries of the earlier form. */
export type SpawnPoint = {
  parent: NodeId;
  /** The entries of the earlier form (but a run's start) the parent had when the child appeared. */
  steps: number;
  /** The runs of the parent that had started by then. */
  runs: number;
};

/** A session the stream released, and where: it becomes a `session_released` entry of the tree. */
export type SessionRelease = { session: ReleasedSession; seq: number; at: number };

/** What both kinds of node plan have. */
type PlannedNode = {
  id: NodeId;
  parent: NodeId | undefined;
  /** The channel's place in a stamp: the tree is 0 and each node 1 and up, in the order ids were minted. */
  lane: number;
  /** The stream `seq` of the entry that made the node, and its time. */
  firstSeq: number;
  firstAt: number;
  /** The `seq` and time the node's end is stamped with. */
  closeSeq: number;
  closeAt: number;
  /** The old cursor of the parent's channel that names where the node was spawned. */
  spawnedAt: string | undefined;
  /** The node as its `opened` entry has it, and as its `closed` entry has it. */
  opened: NodeRecord;
  closed: NodeRecord;
};

/** An agent (the main one, or a sub-agent): its channel is built from the stream. */
export type AgentPlan = PlannedNode & {
  shape: 'agent';
  session: SessionId;
  /** Which life of the session this is: a session that ended and began again is a node for each. */
  segment: number;
  /** The old cursors of this channel that its children name. */
  named: ReadonlySet<string>;
  /** What each run's start says, by run number; none for a run that is not told (`unjoined_prompt`). */
  runs: readonly (RunDecision | undefined)[];
};

/** A command or a service: its channel is two entries, built from the plan alone. */
export type WorkPlan = PlannedNode & {
  shape: 'work';
  /** The task as it was when it started, and as it was last known. */
  first: TaskInfo;
  last: TaskInfo;
  /** Whether the stream never saw the task end. */
  lost: boolean;
};

export type NodePlan = AgentPlan | WorkPlan;

/**
 * The small plan the first pass makes: a node for each session (each life of it) and each command
 * or service, in the order their ids were minted, and what the channels need to be built from the
 * stream. Its size follows the number of nodes and runs, never the number of entries.
 */
export type PreChannelPlan = {
  nodes: readonly NodePlan[];
  /** The channels there are: the tree and each node. */
  lanes: number;
  /** The `seq` the end of the stream is stamped with: one past the last entry's. */
  endSeq: number;
  /** The time of the last entry. */
  endAt: number;
  /** The tree channel entries the stream's queue entries become. */
  queueEntries: number;
  /** Approvals the stream holds: not on the migrated tree. */
  approvals: number;
  /** The sessions the stream released, in stream order: the tree records each. */
  releases: readonly SessionRelease[];
  /** How many nodes the stream never saw end, so they are closed as lost. */
  lost: number;
  /** What the conversation's index says of a main agent whose session never carried a snapshot. */
  fallback: SessionFallback;
  /** Prompts joined to their run by the time of the message, not by its id: informational only. */
  windowJoined: number;
};

/** What the first pass found, and the problems it counted on the way. */
export type Planned = {
  plan: PreChannelPlan;
  problems: BuildProblem[];
  /** The entries the stream's reader skipped, by label. */
  skippedByType: Readonly<Record<string, number>>;
};

/** A run of a main agent with the node it belongs to, in the order the plan lists them. */
export type FlatRun = { node: NodeId; run: RunRecord };

/** How a node's life ended: its terminal state, when, and (for an agent) how its last run did. */
export type NodeEnd = {
  state: Extract<NodeState, 'completed' | 'failed' | 'cancelled' | 'lost'>;
  endedAt: number;
  outcome?: RunOutcome;
};

/** Where a session's snapshot can be known from when its channel opens. */
export type SessionFallback = Pick<StoredConversation, 'title' | 'modelId' | 'effort'>;

/** A history message that may be the text of a run's prompt. */
export type PromptCandidate = { id: MessageId | undefined; at: number | undefined; text: string };

/** What reading the history found for each run that needs it. */
export type PromptMatches = {
  /** By run number: the messages with the run's id. */
  byId: Map<number, PromptCandidate[]>;
  /** By run number: the messages written in the run's window, for a run with no id. */
  byWindow: Map<number, PromptCandidate[]>;
};

/** The history, joined to the runs of the plan. */
export type DecidedRuns = {
  decisions: (RunDecision | undefined)[];
  unjoined: number;
  unmarked: number;
  /** Prompts joined by the time of the message, not by its id. */
  windowJoined: number;
};

/** Where a child appeared in its parent's channel, while the first pass counts. */
export type SpawnState = { parent: SegmentState; steps: number; runs: number };

/** One life of a session, as the first pass builds it: all of it small, whatever the entries. */
export type SegmentState = {
  id: NodeId;
  session: SessionId;
  index: number;
  lane: number;
  parent: SegmentState | undefined;
  spawn: SpawnState | undefined;
  firstSeq: number;
  firstAt: number;
  /** The first snapshot of the session and the newest, and the one that said it ended. */
  firstInfo: SessionInfo | undefined;
  latest: SessionInfo | undefined;
  ended: { info: SessionInfo; at: number; seq: number } | undefined;
  /** Where the stream closed the life, when it did. */
  close: { seq: number; at: number } | undefined;
  /** The entries of the earlier form the life has had so far, a run's start not counted. */
  steps: number;
  /** Only a main agent has runs. */
  tracker: RunTracker | undefined;
};

/** A command or a service, as the first pass builds it. */
export type WorkState = {
  id: NodeId;
  lane: number;
  parent: SegmentState;
  spawn: SpawnState;
  firstSeq: number;
  firstAt: number;
  first: TaskInfo;
  last: TaskInfo;
  ended: { seq: number; at: number } | undefined;
};

/** What a stream entry adds to an agent channel of the earlier form. */
export type FormStep = 'event' | 'update' | 'close';

/**
 * What one stream entry of a session does to its lives: it belongs to life `segment`, it is that
 * life's first (`started`), it adds `steps` to it, and it finishes life `closed` when it is the
 * first entry of the next one (the earlier life's `closed` entry is then written).
 */
export type FormRuling = {
  segment: number;
  started: boolean;
  steps: FormStep[];
  closed?: number;
};

/** An agent the first pass found, before the history is joined: its runs, and where it was spawned. */
export type AgentDraft = Omit<AgentPlan, 'named' | 'runs' | 'spawnedAt'> & {
  spawn: SpawnPoint | undefined;
  records: readonly RunRecord[];
};

/** A command or a service the first pass found, before the spawn point is turned into a cursor. */
export type WorkDraft = Omit<WorkPlan, 'spawnedAt'> & { spawn: SpawnPoint | undefined };

/** What the first pass over the stream found. */
export type PlanDraft = {
  nodes: (AgentDraft | WorkDraft)[];
  lanes: number;
  endSeq: number;
  endAt: number;
  queueEntries: number;
  approvals: number;
  releases: readonly SessionRelease[];
  lost: number;
  /** The text of each prompt the queue says started and a run names, by message id, cut to what a run's entry holds. */
  queueTexts: ReadonlyMap<string, string>;
  problems: BuildProblem[];
};
