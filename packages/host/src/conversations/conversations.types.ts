import type { ExtensionActions } from '@sheavly/extension/action/extension-actions.service';
import type { Harness } from '../host/host.types.js';
import type { Conversation } from '../conversation/conversation.types.js';
import type { AttachmentStore, RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type { DocumentStore, HistoryLog } from '@sheavly/core/store/store.types';
import type { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import type { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import type {
  BuildProblem,
  FailureProblem,
} from '@sheavly/runtime/migration/pre-channel/pre-channel.types';
import type {
  NodeChannelStorage,
  ResumedAgentChannel,
  ResumedTree,
} from '@sheavly/runtime/nodes/nodes.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ResumedChannel } from '@sheavly/runtime/nodes/stored-channel.types';
import type { UsageView } from '@sheavly/protocol/usage/usage.types';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import type { ViewsStored } from '@sheavly/runtime/views/views.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { MessageId, PromptPart } from '@sheavly/protocol/message/message.types';
import type { ModelEffort, ModelId, ModelSelection } from '@sheavly/protocol/model/model.types';
import type { PermissionMode } from '@sheavly/protocol/permission/permission.types';
import type { ProfileId } from '@sheavly/protocol/profile/profile.types';
import type {
  ConversationDetails,
  ConversationId,
  ConversationSummary,
  QueuedPrompts,
  SendPromptRequest,
} from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';

/**
 * What a prompt sends once its skills ran: the text the model reads, and what the user typed
 * (`parts`) when skills ran, for the history. `unknown`: skills a prompt's parts picked that no
 * one has; the prompt isn't sent (the UI's list is stale).
 */
export type PreparedPrompt =
  { text: string; parts?: PromptPart[] | undefined } | { unknown: readonly string[] };

/**
 * What a conversation's skills are, when it has any (a coding UI's, from the workspace). The
 * host knows nothing of skills: the app that builds a conversation gives these.
 */
export type ConversationSkills = {
  /** The skills a prompt can run, for a UI's `/` menu. */
  list: (params: { signal?: AbortSignal | undefined }) => Promise<SkillInfo[]>;
  /** Turns a prompt into what to send: runs the skills its text mentions or its parts pick. */
  prepare: (params: {
    prompt: SendPromptRequest;
    signal?: AbortSignal | undefined;
  }) => Promise<PreparedPrompt>;
};

/**
 * What a conversation's run is, as the app that built it says: the workspace, the model in use
 * and the ones it can switch to, and workspace trust (`details`, which stay as they were when the
 * run was built); and how commands are treated in its workspace now (`permissionMode`, read each
 * time, since the user can change it while the conversation runs). The host only passes it on.
 */
export type ConversationRun = {
  details: () => Omit<
    ConversationDetails,
    keyof ConversationSummary | 'permissionMode' | 'workingRoot'
  >;
  permissionMode: () => Promise<PermissionMode>;
  /**
   * The folder the conversation's agents work from now, when they chose one: read each time, like
   * `permissionMode`, since they can choose another while it runs. An app with no such notion
   * leaves it out.
   */
  workingRoot?: () => Promise<ConversationDetails['workingRoot']>;
  /** Switches to the model with this id, from the next model call; false when there is none. */
  useModel: (id: ModelId, effort?: ModelEffort) => boolean | Promise<boolean>;
};

/** One live conversation the app built: its services, the conversation, and its skills if any. */
export type LiveConversation = {
  harness: Harness;
  conversation: Conversation;
  skills?: ConversationSkills | undefined;
  /**
   * The actions the conversation's extensions serve (`ExtensionActions`, built from what its
   * extension host merged): what `Conversations.callAction` calls. A conversation without any
   * (an app with no extensions) answers every call as `not_found`.
   */
  actions?: Pick<ExtensionActions, 'call'> | undefined;
  /**
   * The attachment types and store the conversation's runs keep files with (the same ones its
   * `createConversation` was given). A prompt that carries attachments is refused (`bad_request`)
   * by a conversation without them, and a reference is looked up in this store only.
   */
  attachments?: RunAttachments | undefined;
  /**
   * What the run is, for `GET /conversations/:id`, and the model it starts on: every conversation
   * has one, since a conversation is always on a model and the host records which.
   */
  run: ConversationRun;
  /** Releases what the app opened for it (its processes, a workspace); after `close`. */
  dispose?: (() => Promise<void>) | undefined;
};

/**
 * What a start can say: history to continue from, the folder the conversation works in and the
 * profile it runs on. Both are for the app to act on (see `CreateConversation`); the host passes
 * them on and records what the run reports.
 */
export type StartConversationParams = {
  messages?: HistoryMessage[] | undefined;
  workspace?: string | undefined;
  profile?: ProfileId | undefined;
  /** The model a new conversation starts on (an id or a name): for the app to resolve and act on. */
  model?: string | undefined;
  /** The reasoning effort a new conversation starts on, for this conversation only. */
  effort?: ModelEffort | undefined;
  /** An explicitly resumed selection, not the profile's last-used preference. */
  modelSelection?: ModelSelection | undefined;
};

/**
 * Builds one conversation, as the app decides it: the provider, tools and hooks, and its skills.
 * `id` is the conversation's own, made by the host before this runs (and a stored one's when it
 * is reopened). `messages`, `workspace` and `profile` are what the start asked for, or what a
 * reopened conversation was kept with: the app decides what an absent one means, and what the run
 * reports (`ConversationRun.details`) is what the host records. `storage`, when the host keeps
 * conversations, is what the app builds the conversation on so it is kept (see
 * `ConversationStorage`). The host picks none of the rest.
 */
export type CreateConversation = (
  params: StartConversationParams & {
    id: ConversationId;
    storage?: ConversationStorage | undefined;
  },
) => Promise<LiveConversation>;

/**
 * What an app builds a kept conversation on: its run goes to `channels` (`createHarness`'s
 * `channels`), and `keepHistory` receives prompt/follow-up previews and finished history
 * (`createConversation`'s `keepHistory`). `resume`, set when a stored conversation is reopened, is
 * the stored log to carry on from (`createHarness`'s `resume`), and the conversation is then
 * `resumed`: its session already ran its `sessionStart` hooks.
 */
export type ConversationStorage = {
  /** The conversation's `shell.json`, shared by its main session and sub-agents. */
  shell: DocumentStore;
  /** The conversation's complete command output, kept with it and readable after a reopen. */
  outputs: OutputStore;
  /** The conversation's attachments: the files its messages refer to, kept with it. */
  attachments: AttachmentStore;
  /**
   * Where each node's channel is kept (`createHarness`'s `channels`). A failed write is announced
   * once as `storage_failed` and ends no run: the conversation goes on without that channel, which
   * takes no more entries until a reopen starts new writers. Only a failed history or index write
   * (the keeper's, retried by `recover`) keeps the conversation from taking more prompts.
   */
  channels: NodeChannelStorage;
  keepHistory: (messages: readonly HistoryMessage[]) => void;
  /** A sub-agent's history so far, whole: only what is new is appended to that session's log. */
  keepAgentHistory: (params: { session: SessionId; messages: readonly HistoryMessage[] }) => void;
  /**
   * The durable history log of a session of this conversation: the main session's when `main`,
   * else sub-agent `session`'s. What the history tools search and read.
   */
  logOf: (params: { session: SessionId; main: boolean }) => HistoryLog;
  resume?: StoredLog | undefined;
};

/** What the service builds a conversation on: the storage when the host keeps anything, else none. */
export type StorageOf = { storage?: ConversationStorage };

/**
 * A prompt the conversation ran itself that failed: which conversation, and what threw. Clients
 * see the failure on the stream (`run_failed`); this is for the app to log with the conversation.
 */
export type PromptFailure = { id: ConversationId; error: unknown };

/**
 * A line waiting in a conversation's queue, with the message id it was accepted with: the id the
 * user message has when the line starts. Never stored: lines a reopen restores get new ones. Its
 * `attachments` are references to files stored when the line was queued (none for a line of text).
 */
export type QueuedLine = QueuedEntry & { messageId: MessageId };

/** What a queued line is without its id, which is what is stored and what a client edits. */
export type QueuedEntry = { text: string; attachments: readonly StoredAttachment[] };

/**
 * The queue as the stream and the store show it: the lines, and the attachments of each (one list
 * per line) when any line has some.
 */
export type QueueView = Pick<QueuedPrompts, 'queued' | 'queuedAttachments'>;

/** One prompt's events, and the text, parts and stored attachments it sent. */
export type SentPrompt = {
  events: AsyncIterable<AgentEvent>;
  text: string;
  parts?: PromptPart[] | undefined;
  attachments?: StoredAttachment[] | undefined;
};

/**
 * What the reopen of a stored conversation found wrong with its agent channels, for the app to
 * log with the conversation: the migration failed (`error` is a store's reason or an error's
 * name, never a message, a path or anything stored; `recorded` is whether the failure is kept so an
 * open that finds every channel as it was does not try again, which is only so for a failure that
 * retrying cannot cure), channels could not be read (`unreadable`:
 * found by reading them now) or were not read because an earlier open found them so and they did
 * not change (`skipped_known_unreadable`), or the migration was not tried because it failed and
 * nothing changed since (`migration_skipped`). A conversation stored before the channel layout is
 * told as `pre_channel_started` (before the work), then `pre_channel_migrated` (counts and the
 * time taken) or `pre_channel_failed` (a closed reason, the problems counted and the time taken).
 * A reopen restored from the channels that could not put back every session or read every
 * session's channel is told as `restore_gaps`: the sub-agents left out (`lostSessions`, as for a
 * conversation stored before the session id) and the sessions whose channel the store could not
 * read (`factsUnknown`), counts only, once per reopen. The report a completed sub-agent owed is
 * told as `agent_report_lost` when its stored history proved damaged (the notice that says so was
 * written, and the report is gone) or `agent_report_owed` when the history could not be read and
 * proved nothing (no notice was written, and the next reopen tries again), each with the
 * sub-agent's `session` and nothing the history held. A sub-agent the reopen would go on with whose
 * stored history could not be read is told as `agent_history_unreadable`, with its `session`: it
 * is not gone on with, and ends as it would have, since a run could not continue from a history
 * that is not there; so is one whose stored node channel cannot be gone on from (it ends in
 * `closed`, holds nothing, is of an unknown form, counts bytes or fails to read), told as
 * `agent_channel_unreadable`, and it, with everything under it, is closed as `lost` in its
 * channel and the tree. A `storage_failed` event that could not be
 * published is told as `announce_failed`, with the id alone and never its message.
 * `channels` are node ids, at most
 * `MAX_PROBLEM_CHANNELS` of them, and `count` is how many there are.
 */
export type StoredChannelsProblem =
  | { id: ConversationId; kind: 'migration_failed'; error: string; recorded: boolean }
  | { id: ConversationId; kind: 'unreadable'; channels: string[]; count: number }
  | { id: ConversationId; kind: 'skipped_known_unreadable'; channels: string[]; count: number }
  | { id: ConversationId; kind: 'migration_skipped' }
  | { id: ConversationId; kind: 'restore_gaps'; lostSessions: number; factsUnknown: number }
  | { id: ConversationId; kind: 'announce_failed' }
  | { id: ConversationId; kind: 'agent_report_lost'; session: SessionId }
  | { id: ConversationId; kind: 'agent_report_owed'; session: SessionId }
  | { id: ConversationId; kind: 'agent_history_unreadable'; session: SessionId }
  | { id: ConversationId; kind: 'agent_channel_unreadable'; session: SessionId }
  | { id: ConversationId; kind: 'pre_channel_started' }
  | ({ id: ConversationId; kind: 'pre_channel_migrated' } & PreChannelCounts)
  | {
      id: ConversationId;
      kind: 'pre_channel_failed';
      reason: PreChannelFailureReason;
      durationMs: number;
      /** What the builders had found when it failed; none when it failed before they had a report. */
      problems: readonly BuildProblem[];
    };

/**
 * Why a conversation stored before the channel layout could not be migrated: the builders' own
 * closed reason (`PreChannelError.reason`), a store's reason, or `unexpected` for anything else.
 * Never a message: both errors' causes may name a path.
 */
export type PreChannelFailureReason = FailureProblem | StoreError['reason'] | 'unexpected';

/**
 * What migrating a conversation stored before the channel layout came to: it was `migrated`, it
 * `has_channels` already (left as it is), it has `nothing_to_migrate` (no stream entry), or it
 * `failed` for a closed reason and has no channels, so a later migration tries again.
 */
export type PreChannelMigration =
  | { outcome: 'migrated' | 'has_channels' | 'nothing_to_migrate' }
  | { outcome: 'failed'; reason: PreChannelFailureReason };

/**
 * How far the migration of one conversation is, written by the migration and read by whoever asks:
 * the migration only increments `done`. `total` is the number of channels it creates, known once it
 * has planned them (`writing`); `done` the channels written whole so far. Holds numbers only.
 */
export type RunningMigration = {
  phase: 'planning' | 'writing';
  done: number;
  total: number | undefined;
};

/** What a migrated conversation's report holds, for the app's log: counts and kinds only. */
export type PreChannelCounts = {
  /** How many channels were created: the tree and each node. */
  channelCount: number;
  windowJoined: number;
  unjoinedPrompts: number;
  lostNodes: number;
  /** The problems the builders counted that leave something optional out, a kind and a count each. */
  warnings: readonly BuildProblem[];
  durationMs: number;
};

/**
 * What moving a reopened conversation's stored agent channels to the item form came to, for the
 * stream to say: the storage failure that stopped it (the conversation is served all the same, the
 * channels as they were), and how many channels could not be read and stayed in the earlier form.
 * Both are what this open found: a failure that was not tried again, and channels that were not
 * read again, are not here, since the stream told them once.
 */
export type StoredChannelMigration = {
  /** The storage failure that stopped it, or `unexpected` for any other error (never quoted). */
  failure: StoreError | 'unexpected' | undefined;
  /** Whether that failure is kept, so the next open does not try again until a channel changes. */
  recorded: boolean;
  unreadable: number;
};

/**
 * Where a live conversation's title came from: `default` (none yet; its first prompt titles it),
 * `prompt` (made from a prompt) or `user` (a client chose it; nothing replaces it).
 */
export type TitleSource = NonNullable<StoredConversation['titleSource']>;

/** What the stored channels of a reopened conversation left, for its writers to go on from. */
export type ResumedStorage = {
  tree?: ResumedTree | undefined;
  usage?: ResumedChannel<UsageView> | undefined;
  views?: ResumedChannel<ViewsStored> | undefined;
  /** The write order it goes on with (`ConversationOrder.readStored`). */
  order?: ConversationOrder | undefined;
  /** The node counter it goes on with (`NodeIds.readStored`), so no new id is a stored one. */
  ids: NodeIds;
  /** Where the channels of the agents it goes on with stand (`NodeChannelWriter.readStoredAgents`). */
  agents?: ReadonlyMap<NodeId, ResumedAgentChannel> | undefined;
};

/**
 * The stored history of a sub-agent a reopened conversation goes on with: `logged` entries are in
 * its log, and `messages` is that history with a placeholder for every tool call that never
 * returned, so the keeper appends what the repair added and a run can continue from it.
 */
export type RestoredAgentHistory = {
  session: SessionId;
  logged: number;
  messages: HistoryMessage[];
};

/** The most entries and JSON bytes (as UTF-8) a stored history may hold to be read for a reopen. */
export type HistoryReadLimits = { entries: number; bytes: number };

/**
 * What a reopen reads of the sub-agents' histories at most: `each` bounds one history, `total`
 * every history it goes on with together.
 */
export type RestoredHistoryLimits = { each: HistoryReadLimits; total: HistoryReadLimits };

/** A history read within its limits: its entries and the JSON bytes they measured. */
export type BoundedHistory = { messages: HistoryMessage[]; bytes: number };

/** Which stored conversations `listStored` keeps: those whose title has `search`, of that folder and profile. */
export type StoredListFilters = {
  search?: string | undefined;
  workspace?: string | undefined;
  profile?: string | undefined;
};

/**
 * What `readStoredHead` reads of a stored conversation before the sub-agents' histories: the
 * sessions as the channels give them back (`restoredLog`, whose `openNodes` are the candidates to
 * go on with) and the time its repairs are stamped with (`at`).
 */
export type StoredHead = {
  preChannelFailure: PreChannelFailureReason | undefined;
  stored: StoredConversation;
  /** How many entries its history log holds. */
  logged: number;
  /** Its history with a placeholder for every tool call that never returned. */
  repaired: HistoryMessage[];
  at: number;
  resumedTree: ResumedTree | undefined;
  restoredLog: StoredLog;
};

/** What reopening a stored conversation starts from. */
export type StoredConversationState = {
  /** Why the channels of a conversation stored before the channel layout could not be built; none otherwise. */
  preChannelFailure: PreChannelFailureReason | undefined;
  /** Its index entry as stored. */
  stored: StoredConversation;
  /** How many entries its history log holds: `messages` may be longer by the placeholders. */
  logged: number;
  /** Its history, with a placeholder for every tool call that never returned. */
  messages: HistoryMessage[];
  /** The histories of the sub-agents it goes on with, repaired the way its own history is. */
  agents: RestoredAgentHistory[];
  /** Its stream, to carry on from. */
  resume: StoredLog;
  /** Where its stored tree channel stands, for the tree writer to go on from; none stored yet. */
  resumedTree: ResumedTree | undefined;
  /** Where its stored usage channel stands, for the usage writer to go on from; none stored yet. */
  resumedUsage: ResumedChannel<UsageView> | undefined;
  /** What every stored channel left, the tree's, usage's and views' among them, for the writers to go on from. */
  resumed: ResumedStorage;
  /** The write order, one past the highest any stored channel holds, for every writer to stamp with. */
  order: ConversationOrder;
  /** The node counter, past the highest number a stored channel or the tree names, for the registry to mint from. */
  ids: NodeIds;
};
