import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, ChannelLog } from '@sheavly/core/store/store.types';
import type { ConversationChannelName, CursorKind } from '@sheavly/protocol/channel/channel.types';
import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ItemEvent, ItemId } from '@sheavly/protocol/item/item.types';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunOutcome, SessionId } from '@sheavly/protocol/session/session.types';
import type { StateOf } from '@sheavly/protocol/status/status.types';
import type { ConversationSnapshot } from '@sheavly/protocol/subscription/subscription.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { UsageView } from '@sheavly/protocol/usage/usage.types';
import type { FeedRecord } from '../sessions/sessions.types.js';
import type { ViewsStored } from '../views/views.types.js';
import type { ConversationOrder } from './conversation-order.service.js';
import type { NodeIds } from './node-ids.service.js';
import type { ChannelStamp, ResumedChannel } from './stored-channel.types.js';

/**
 * What the channel writers need of the sessions to store and send what the loops make: the run
 * feed from now on (events and items, in the order they were published), and the node a session
 * is (a session's id is not its node's). `SessionRegistry` is one.
 */
export type RunSource = {
  subscribeRun: (listener: (record: FeedRecord) => void) => () => void;
  nodeIdOf: (id: SessionId) => NodeId | undefined;
};

/** An `item_started` event: what an item's first telling holds, and what a snapshot repeats. */
export type StartedEvent = Extract<ItemEvent, { type: 'item_started' }>;

/**
 * An item that has started and not completed, on one agent channel. A message holds its text so
 * far, including what still waits in the delta window (`tracking` is false once a delta did not
 * fit or did not follow it, and the text is then what was held until then); a tool call holds
 * its header. A reasoning item is born whole and is never open.
 */
export type OpenItem =
  | { kind: 'message'; started: StartedEvent; text: string; tracking: boolean }
  | { kind: 'tool_call'; started: StartedEvent };

/** Message text that was heard and not yet sent live: one delta, from `offset`, until its window ends. */
export type PendingDelta = {
  itemId: ItemId;
  offset: number;
  text: string;
  timer: NodeJS.Timeout;
};

/** The items one agent channel has open, oldest first, and the delta waiting out its window. */
export type OpenChannelItems = {
  items: OpenItem[];
  window?: PendingDelta | undefined;
};

/** Where a node is: the protocol's one lifecycle, whatever its kind. */
export type NodeState = StateOf<'node'>;

/** A kind an extension adds: `<extension>.<name>`. */
export type ExtensionNodeKind = `${string}.${string}`;

/** The kinds the harness has. An extension's kind is one too. */
export type NodeKind = 'agent' | 'command' | 'service' | ExtensionNodeKind;

/**
 * The shape an extension's node kind was contributed with, which the node is started with: the
 * version of its `data` and how its channel numbers its entries.
 */
export type ExtensionNodeShape = { version: number; cursor: CursorKind };

/**
 * What a node of an extension's kind holds beyond the common fields: its shape, and what the
 * extension set through the host's checked paths. Until it sets `text`, the node's title stands in
 * for it on the wire.
 */
export type ExtensionBody = ExtensionNodeShape & { data: JsonValue; text?: string };

/** What an extension may set on its node, once the host checked each field. */
export type ExtensionFields = {
  title?: string | undefined;
  status?: string | undefined;
  data?: JsonValue | undefined;
  text?: string | undefined;
};

/** What an extension writes on its node's channel: the type it contributed, and the entry's content. */
export type ExtensionEntryBody = { type: string; version: number; data: JsonValue; text: string };

/**
 * What the registry keeps of one node. Every method that returns a node hands out a copy, never
 * the live record. The entries of a channel are not copied per reader: they are shared, and read
 * only by contract (`ReadableChannel` has no way to append).
 */
export type NodeRecord = {
  /** Only a node of an extension's kind has one. */
  body?: ExtensionBody;
  id: NodeId;
  kind: NodeKind;
  /**
   * The node that started this one, and so the one that owns it: a caller sees the nodes it
   * started and those nobody did. None for the main agent.
   */
  parent?: NodeId;
  title: string;
  /** What an agent last said it was doing (`report_status`). */
  status?: string;
  state: NodeState;
  startedAt: number;
  endedAt?: number;
  /** The tool call, in the parent's history, that started it. */
  spawnedBy?: CallId;
  /** The session an agent runs as: the link to its stored history. None for any other kind. */
  sessionId?: SessionId;
  modelId?: ModelId;
  effort?: ModelEffort;
  /** How an agent's last run ended: set once a run finishes, whether it went idle or ended. */
  lastOutcome?: RunOutcome;
};

/**
 * What the tree records of a released session: its id, the session that started it (none for a
 * main session) and when it started. A `SessionInfo` is one.
 */
export type ReleasedSession = {
  id: SessionId;
  parentId?: SessionId | undefined;
  startedAt: number;
};

/** What starts a node. A node always starts `running`, or as it was, when restored. */
export type OpenNode = {
  kind: NodeKind;
  /**
   * For a node of an extension's kind, the shape it was contributed with. Left out, the node is
   * version 1 with a sequence cursor: only a host scope that checked the kind sets it.
   */
  shape?: ExtensionNodeShape | undefined;
  parent?: NodeId | undefined;
  title: string;
  spawnedBy?: CallId | undefined;
  /** For an agent, the session it runs as. */
  sessionId?: SessionId | undefined;
  modelId?: ModelId | undefined;
  effort?: ModelEffort | undefined;
};

/**
 * A node as a stored conversation left it, to put back as it was. `id` is the id the stored node
 * had, for one a reopened conversation goes on with (`NodeIds.adopt`); left out, the registry
 * mints one.
 */
export type RestoredNode = OpenNode & {
  id?: NodeId | undefined;
  state: NodeState;
  startedAt: number;
  endedAt?: number | undefined;
  lastOutcome?: RunOutcome | undefined;
  status?: string | undefined;
};

/**
 * One entry of a channel: the node as it was after the change. `opened` is the first entry of a
 * node's channel, `closed` its last; `updated` is a change while it lives (idle, running again, its
 * status or model). The tree channel carries every node's entries.
 */
export type NodeEntry = { cursor: number; at: number } & NodeEntryContent;

/**
 * What an entry says, before the channel numbers it. An `entry` is what an extension wrote on its
 * node's channel; it is on that channel only, never on the tree.
 */
export type NodeEntryContent =
  | { type: 'opened' | 'updated' | 'closed'; node: NodeRecord }
  | { type: 'entry'; node: NodeRecord; entry: ExtensionEntryBody };

/**
 * Where a conversation's node channels are kept, when they are: the log of a channel by name (a
 * node's id), and who to tell, once, when a write fails. A failed write leaves that channel as it
 * was (it takes no more entries, so a log never reads as whole with an entry missing) and the run
 * goes on: reopening the conversation closes the channel as `lost`.
 */
export type NodeChannelStorage = {
  log: (channel: string) => ChannelLog;
  /**
   * The conversation's write order (`ConversationOrder`): every writer of its channels stamps the
   * entries it is told with it, so one counter orders them all. A reopened conversation's is made
   * from what its channels stored (`ConversationOrder.readStored`).
   */
  order: ConversationOrder;
  onFailure?: ((failure: StoreError) => void) | undefined;
  /**
   * What the stored tree channel left when the conversation was reopened (`TreeChannelWriter.readStored`):
   * the tree writer goes on from it. Absent for a new conversation, and for one that has no tree
   * channel stored yet.
   */
  resumedTree?: ResumedTree | undefined;
  /**
   * What the stored usage channel left when the conversation was reopened
   * (`UsageChannelWriter.readStored`): the usage writer goes on from it. Absent for a new
   * conversation, and for one that has no usage channel stored yet.
   */
  resumedUsage?: ResumedChannel<UsageView> | undefined;
  /**
   * What the stored views channel left when the conversation was reopened
   * (`ViewsRegistry.readStored`): the views registry goes on from it. Absent for a new
   * conversation, and for one that has no views channel stored yet.
   */
  resumedViews?: ResumedChannel<ViewsStored> | undefined;
  /**
   * The stored channels of the agents a reopened conversation goes on with, by node id
   * (`NodeChannelWriter.readStoredAgents`): the writer continues each one where it stands instead
   * of opening it again. An agent with none here opens a channel of its own.
   */
  resumedAgents?: ReadonlyMap<NodeId, ResumedAgentChannel> | undefined;
} & NodeCounterStorage;

/**
 * A stored agent channel as a reopened conversation finds it: `next` is the position of its next
 * entry, `written` how many entries the store holds (the ordinal of the next one) and `stored` the
 * cursor of its newest, or why it cannot be gone on from (it ends in `closed`, is of a form this
 * release does not know, or the store fails), in which case it is not written and the failure is
 * told once. `node` is the agent as the channel's newest `opened` or `updated` entry within its last
 * few entries holds it (`RESUMED_TAIL_ENTRIES`), so a reopen can tell a changed agent from an
 * unchanged one without the stored tree; none when that entry is further back or unreadable.
 */
export type ResumedAgentChannel =
  { next: number; written: number; stored: string; node?: AgentNodeView } | { failure: StoreError };

/**
 * Whether the conversation is a new one or one reopened from the store, and the node counter its
 * registry mints ids from (`ids`). A new one starts at 1 (`ids` may still be given); a reopened one
 * must hand in the counter its store left (`NodeIds.readStored`), so no id it mints is the name of
 * a channel its earlier life stored: a reopened conversation with no counter is not representable.
 * `reopened` also tells the usage writer that, when no usage channel is stored, the one it opens
 * did not count what the conversation had already used (`earlierUncounted`), so its figures read
 * as a lower bound.
 */
export type NodeCounterStorage =
  { reopened?: false | undefined; ids?: NodeIds | undefined } | { reopened: true; ids: NodeIds };

/**
 * The stored tree channel as a reopened conversation finds it: where it stands (`next` is the
 * position of the next entry, `last` the entry before it) and the tree its entries build, or why it
 * cannot be gone on from (a damaged entry, a channel that ends in `closed`, a disk that fails), in
 * which case the tree channel is not written and the failure is told.
 */
export type ResumedTree =
  | {
      next: number;
      last: { cursor: string; at: number };
      tree: TreeView;
      /** The sessions the channel's `session_released` entries name, in the order they were written. */
      released: ReleasedSession[];
      /**
       * Every agent node the channel ever held, as its newest entry left it, in the order the nodes
       * first appeared. Unlike `tree`, which keeps at most `MAX_TREE_NODES` nodes (an old ended one
       * is dropped for a new one, commands and services included), nothing here is dropped: the
       * sessions of a reopened conversation are read from it.
       */
      agents: AgentNodeView[];
      /**
       * When each agent node entered the state its newest entry holds (`StoredTree.stateSince`):
       * for an idle one, since when it has been idle. A node a channel does not time is absent.
       */
      stateSince?: ReadonlyMap<NodeId, number>;
    }
  | { failure: StoreError };

/** An agent's node as the tree channel carries it. */
export type AgentNodeView = Extract<TreeView['nodes'][number], { kind: 'agent' }>;

/**
 * What reading the stored tree channel folds: the tree, the releases it recorded and the agent
 * nodes, by node id, in the order the nodes first appeared (a map keeps that order when a node's
 * entry replaces an earlier one). The list and the map are added to in place as the entries are
 * folded (`foldStoredTree`). `stateSince` holds, for each agent node, the `at` of the newest entry
 * that gave it its current state (or opened it): a title, status or model change does not move it.
 */
export type StoredTree = {
  tree: TreeView;
  released: ReleasedSession[];
  agents: Map<NodeId, AgentNodeView>;
  stateSince: Map<NodeId, number>;
};

/**
 * What a writer knows of the agents a reopen goes on with: the stored channels the host read
 * (`channels`), what the stored tree held of them (`stored`) and the nodes the registry put back
 * under their stored id (`restored`), whose channel the store holds whether or not it was read.
 */
export type ResumeSources = {
  channels: ReadonlyMap<NodeId, ResumedAgentChannel> | undefined;
  stored: ReadonlyMap<NodeId, AgentNodeView> | undefined;
  restored: ReadonlySet<NodeId>;
};

/**
 * How the channel of an agent restored under its stored id begins (`resumedStartOf`): the state to
 * write it from, the failure to tell once when it cannot be gone on from (its state is then
 * broken), and whether the agent differs from what was stored and says so with an `updated` entry.
 */
export type ResumedStart = { state: Begun; failure?: StoreError; changed: boolean };

/**
 * What the node channel writer knows of a channel it has begun: where it stands, and whether it
 * still writes. An agent's channel is numbered and is in the item form (it stores one entry for
 * each completed item, not the events they replace); a command's or a service's counts bytes.
 */
export type Begun = ({ kind: 'sequence'; next: number } | { kind: 'bytes'; offset: number }) & {
  broken: boolean;
  /** How many entries the store took: the place the next one has in the channel's log. */
  written: number;
  /** The cursor of the newest entry the store took: what a child's `spawnedAt` can name. */
  stored?: string;
};

/**
 * What a follower of a channel is told, in the order it happened: an entry the store took, with
 * its place in the channel's log (`ordinal`: 0 for the first, with no gap, so what a reader of the
 * store holds and what a follower hears can be joined without a gap or a repeat), what an item of
 * an agent's channel says as it happens and the channel does not store (`live`: an `item_started`
 * or a coalesced `item_delta`, told at the moment the writer decides to send it, so it has no
 * place in the log), or that the channel takes no more entries: it failed (`failed`), or its
 * writer was stopped because the conversation closed (`stopped`): nothing is wrong, the channel is
 * left open for a reopen to go on in, and everything it took is stored.
 */
export type ChannelEvent =
  | { type: 'stored'; entry: ChannelEntry; ordinal: number }
  | { type: 'live'; event: ItemEvent }
  | { type: 'failed' }
  | { type: 'stopped' };

/**
 * A channel of the conversation itself, as the host serves it (the tree is the first): a writer
 * that stores its entries, tells its followers, and holds a view a subscriber can start from. The
 * host knows a channel only by this, so it serves a new one with no change of its own.
 */
export type ConversationChannel = {
  readonly name: ConversationChannelName;
  /** The first failed write, if any. The channel takes no more entries after it. */
  readonly failure: StoreError | undefined;
  /** Resolves once every entry told so far has been written, or its write has failed. */
  flush: () => Promise<void>;
  /**
   * The channel's view as the stored entries leave it, with the cursor of the last: what a
   * subscriber starts from (`from: snapshot`), then follows after that cursor. Waits for the entries
   * told so far to be stored first, and rejects with the failure once the channel has failed.
   */
  snapshot: () => Promise<ConversationSnapshot>;
  /**
   * Calls `listener` for each entry the store takes from now on, with its place in the log, and
   * once if the channel fails or its writer is stopped. Returns the stop.
   */
  follow: (listener: (event: ChannelEvent) => void) => () => void;
  /** Whether the writer may still write: it has not failed or been stopped. */
  writing: () => boolean;
  /**
   * Stops writing, for a conversation that was closed: what was told is written, then the followers
   * are told nothing more will come. Safe to repeat.
   */
  stop: () => Promise<void>;
};

/** What `closeLostChannels` did: the channels it closed, and the ones it could not or did not. */
export type LostChannels = {
  /** Channels that had no `closed` entry and now end as `lost`. */
  closed: string[];
  /** Channels with no `closed` entry that the store refused one for, being at a limit. */
  full: string[];
  /**
   * Channels with no `closed` entry whose `opened` entry names a form this release does not know:
   * data of a newer release, left as it is, not closed.
   */
  unsupported: string[];
  /**
   * Channels the store could not read or close (a damaged or unreadable file, a disk that failed),
   * each with why. They were left as they were, and the others were repaired.
   */
  failed: { channel: string; failure: StoreError }[];
};

/** Where a stored channel stood: the channel and the cursor of its newest entry. */
export type ChannelPosition = { channel: string; cursor: string };

/** Where an entry of the conversation's tree channel is, and when it was written. */
export type TreeStamp = ChannelStamp;

/** Where to start reading a channel: its first entry, only what comes, or a position. */
export type ChannelStart = 'start' | 'now' | number;

/**
 * What a command to an open node reaches (`NodeCommands.target`): the main agent, whose cancel is
 * the conversation's stop and which takes the user's messages; a sub-agent, stopped through its
 * task; a command, a service or work of an extension's kind, through its task; or a node no task
 * runs (one restored from a stored conversation), which nothing can cancel.
 */
export type NodeTarget =
  | { kind: 'main-agent'; sessionId: SessionId }
  | { kind: 'sub-agent'; sessionId: SessionId; taskId: TaskId }
  | { kind: 'work'; taskId: TaskId }
  | { kind: 'other'; nodeKind: NodeKind };

/**
 * What a cancel of a node answers (`NodeCommands.cancel`): whether the node's task had exited when
 * the answer was made. False means the kill was sent and the process had not exited within the
 * wait, so it may still run.
 */
export type NodeCancelResult = { ended: boolean };

/** Reads a channel's entries; the registry alone appends to it. */
export type ReadableChannel = {
  /** The position the next entry will have. */
  readonly next: number;
  /** The entries from `from`, oldest first. Throws `cursor_out_of_range` past either end. */
  read: (from: number) => NodeEntry[];
  /** Calls `listener` for the entries from `start` and then each new one. Returns a stop. */
  follow: (listener: (entry: NodeEntry) => void, start?: ChannelStart) => () => void;
};
