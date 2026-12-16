import { randomUUID } from 'node:crypto';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { UsageSnapshot } from '@sheavly/protocol/usage/usage.types';
import { SubscriptionHub } from '../subscriptions/subscription-hub.service.js';
import type { Subscription } from '../subscriptions/subscription.service.js';
import { snapshotOfChannel } from '../subscriptions/conversation-snapshot.helper.js';
import { refuseSeededAttachments } from './attachments.helper.js';
import { detailsOf } from './details.helper.js';
import { skillsOf } from './skills.helper.js';
import type { FormatWatch } from './format-watch.service.js';
import type { ConversationKeeper } from './keeper.service.js';
import { StoredAccess } from './stored-access.service.js';
import { StoredOperations } from './stored-operations.service.js';
import { ConversationInputs } from './inputs.service.js';
import { switchModel } from './model-switch.helper.js';
import { cancelNode, messageNode } from './node-commands.helper.js';
import { readAndRepairStored } from './stored-reopen.helper.js';
import { ModelChanges } from './model-changes.service.js';
import type {
  CreateConversation,
  LiveConversation,
  PromptFailure,
  SentPrompt,
  StartConversationParams,
  StoredChannelsProblem,
  StoredListFilters,
} from './conversations.types.js';
import {
  announceChannelFailures,
  beginConversation,
  closeLiveConversation,
  requireLive,
} from './lifecycle.helper.js';
import { storageBuilderOf, storageHealthOf } from './storage.helper.js';

import { summaryOf } from './conversations.utils.js';
import { renameConversation, validTitleOf } from './rename.helper.js';
import { withTitleFromHistory } from './titling.helper.js';
import type { NodeCancelResult } from '@sheavly/runtime/nodes/nodes.types';
import type { ApprovalId, ApprovalResponse } from '@sheavly/protocol/approval/approval.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import type {
  ConversationDetails,
  ConversationId,
  ConversationSummary,
  QueuedPrompts,
  SendPromptRequest,
} from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { SubscribeRequest } from '@sheavly/protocol/subscription/subscription.types';
import type {
  MigrateStoredResponse,
  MigrationStatus,
  StoredConversation,
} from '@sheavly/protocol/store/store.types';
import type { TreeSnapshot } from '@sheavly/protocol/tree/tree.types';

/**
 * The live conversations a host serves, by id: each built by the app's `create`, with the
 * operations a UI calls on them. No transport: an in-process UI calls these directly, and the
 * HTTP server only turns requests into these calls, so both behave the same.
 *
 * Given a `store`, every conversation is kept as it runs (its channels, its history and an index
 * entry), a past one can be listed (`listStored`) and reopened (`reopen`), and one whose history
 * or index cannot be written is refused its next prompt rather than carried on unrecorded. A
 * channel that cannot be written is announced once and goes on without it until a reopen.
 */
export class Conversations {
  readonly #create: CreateConversation;
  readonly #cancelWaitMs: number | undefined;
  readonly #store: ConversationStore | undefined;
  readonly #onStoredChannelsProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  readonly #live = new Map<ConversationId, LiveConversation>();
  /** Each live conversation's keeper, when the host has a store. */
  readonly #keepers = new Map<ConversationId, ConversationKeeper>();
  /** Makes each conversation's keeper and storage, which announce what they fail to write. */
  readonly #storages: ReturnType<typeof storageBuilderOf>;
  readonly #modelChanges = new ModelChanges();
  /** Whether a live conversation's storage failed, and the retry of it. */
  readonly #health = storageHealthOf({ keepers: this.#keepers, live: (id) => this.get(id) });
  /** The prompt each conversation is preparing, and the lines waiting in its queue. */
  readonly #inputs: ConversationInputs;
  /** The reopens, closes and deletes under way, which never overlap on one conversation. */
  readonly #stored = new StoredAccess();
  /** Delete, rename and migrate of a stored conversation, through the same `#stored`. */
  readonly #storedOps: StoredOperations;
  readonly #subscriptions: SubscriptionHub;

  constructor(params: {
    create: CreateConversation;
    store?: ConversationStore;
    /**
     * Told when a prompt the conversation runs itself (one `submit` started or queued) fails, with
     * the conversation's id: clients see it on the stream (`run_failed`), and nothing awaits it,
     * so the app logs it.
     */
    onPromptFailure?: (failure: PromptFailure) => void;
    /**
     * Told what a reopen found wrong with a stored conversation's agent channels: a migration that
     * failed or was not tried again, channels that could not be read or were not read again (see
     * `StoredChannelsProblem`), with the conversation's id and only ids, counts and names. Nothing
     * awaits it, so the app logs it; one that throws does not stop the reopen.
     */
    onStoredChannelsProblem?: (problem: StoredChannelsProblem) => void;
    /** How long a node's cancel waits for its process to exit; for tests, else the runtime's wait. */
    cancelWaitMs?: number;
    /**
     * Where the app tells of the upgrades its store runs (see `FormatWatch`): `migrateStored`
     * follows the upgrade of its conversation, so its progress and its answer are the upgrade's.
     */
    formatWatch?: FormatWatch;
  }) {
    this.#cancelWaitMs = params.cancelWaitMs;
    this.#create = params.create;
    this.#store = params.store;
    this.#onStoredChannelsProblem = params.onStoredChannelsProblem;
    this.#storages = storageBuilderOf({
      store: params.store,
      keepers: this.#keepers,
      live: this.#live,
      onProblem: params.onStoredChannelsProblem,
    });
    this.#storedOps = new StoredOperations({
      access: this.#stored,
      store: params.store,
      isLive: (id) => this.#live.has(id),
      onProblem: params.onStoredChannelsProblem,
      watch: params.formatWatch,
    });
    this.#subscriptions = new SubscriptionHub({ store: params.store });
    this.#inputs = new ConversationInputs({
      store: params.store,
      storage: this.#health,
      keepTitle: ({ id, title }) =>
        this.#keepers.get(id)?.keepIndex({ title, titleSource: 'prompt' }),
      onPromptFailure: params.onPromptFailure,
      onUnpublished: (id) => this.#storages.unpublished(id)(),
    });
  }

  /**
   * Starts a conversation, empty or continuing `messages`, and returns its id. `workspace` and
   * `profile` are for the app to act on (see `StartConversationParams`). Throws `bad_request` for
   * `messages` that hold attachments: a reference belongs to the conversation that stored the
   * file, and this one has none (see `refuseSeededAttachments`).
   */
  async start(params: StartConversationParams = {}): Promise<ConversationId> {
    refuseSeededAttachments(params.messages);

    const id = conversationIdSchema.parse(randomUUID());
    const keeper = this.#storages.keeperFor(id);
    const live = await this.#create({
      id,
      messages: params.messages,
      workspace: params.workspace,
      profile: params.profile,
      model: params.model,
      effort: params.effort,
      ...(keeper && this.#storages.storageFor({ id, keeper })),
    });

    this.#live.set(id, live);
    // Titled from the seed only when it gave a title: otherwise the first prompt titles it.
    const begun = beginConversation({ id, live, keeper, messages: params.messages });

    this.#inputs.open({ id, live, restored: [], ...begun });
    announceChannelFailures({ live, repairs: [], onUnpublished: this.#storages.unpublished(id) });

    return id;
  }

  /**
   * Brings a stored conversation back to life under its own id, continuing from its history:
   * its stream carries on from the last stored entry, its sessions are back, and a sub-agent
   * that was running when the process ended is `interrupted`. A conversation that is already
   * live is left as it is. `not_found` when the store has no such conversation (or the host
   * keeps none).
   */
  async reopen(id: ConversationId): Promise<ConversationId> {
    if (this.#live.has(id)) return id;

    return this.#stored.reopen({
      id,
      isLive: () => this.#live.has(id),
      read: () => this.#reopenStored(id),
    });
  }

  /**
   * Deletes stored conversation `id` for good: its index entry, stream, histories, channels and
   * kept outputs, with nothing kept to restore it. A conversation that is closing is waited for.
   * Throws `conversation_live` for one that is live or being reopened (close it first), and
   * `not_found` when the host keeps no such conversation, which a second delete is. A delete and a
   * reopen of one id never overlap: a reopen that arrives while the delete is still checking wins,
   * and the delete is refused as being reopened; one that arrives once the removal has started
   * waits for it and finds nothing (`not_found`).
   */
  async deleteStored(id: ConversationId): Promise<void> {
    await this.#storedOps.delete(id);
  }

  /**
   * Gives stored conversation `id` the title `title`, as a client chose it, in its index only:
   * `titleSource` becomes `user` so no automatic title replaces it, a reopen shows it, and
   * `updatedAt` stays (a name is not activity, unlike a live rename). Throws `bad_request` for a
   * title `rename` refuses, `conversation_live` for a conversation that is live, being reopened or
   * being closed (its keeper writes its index: rename it with `rename`), and `not_found` when the
   * host keeps no such conversation. Two renames of one id run in turn and the last wins; a reopen
   * that arrives during one waits for it, and a delete and a rename of one id resolve in the order
   * they began.
   */
  async renameStored(params: { id: ConversationId; title: string }): Promise<void> {
    await this.#storedOps.rename(params);
  }

  /**
   * Makes stored conversation `id` current through the store's format chain (`makeCurrent`) and
   * changes nothing else: it is not reopened. Answers `migrated` (the upgrade began below the
   * channel layout), `has_channels`, `nothing_to_migrate` or `failed` with a closed `reason`, which
   * a later call tries again; a conversation the chain refuses (stuck below the latest version, a
   * step that failed, newer than the program) throws `storage_failed` with the refusal's line.
   * Waits for a close, a delete or a rename of `id`; throws `conversation_live` for a live
   * conversation or one being reopened, and `not_found` for an unknown one. A call while one runs
   * for `id` joins it, and a reopen that comes after waits for it.
   */
  async migrateStored(id: ConversationId): Promise<MigrateStoredResponse> {
    return this.#storedOps.migrate(id);
  }

  /**
   * How far the migration of stored conversation `id` is (`migrateStored`): `idle`, or running,
   * `planning` with no total and then `writing` with the channels done of the total. `not_found`
   * for an unknown conversation.
   */
  async migrationProgress(id: ConversationId): Promise<MigrationStatus> {
    return this.#storedOps.migrationStatus(id);
  }

  async #reopenStored(id: ConversationId): Promise<ConversationId> {
    // What could not be repaired is announced below, and does not stop the conversation reopening.
    const { read, repaired } = await readAndRepairStored({
      store: this.#store,
      id,
      onProblem: this.#onStoredChannelsProblem,
    });
    const { stored, logged, messages, resume, resumed } = read;

    // Parked by the queue: reopening never runs them. A broken file fails the reopen here, before
    // anything is live, rather than leave a conversation without its queue.
    const restored = await this.#inputs.stored(id);
    const keeper = this.#storages.keeperFor(id);
    const storage = keeper && this.#storages.storageFor({ id, keeper, resumed }).storage;
    const live = await this.#create({
      id,
      messages,
      // The conversation is reopened where it was kept: the app builds it on the same folder and
      // profile, whatever it would pick for a new one now.
      workspace: stored.workspace,
      profile: stored.profile,
      modelSelection: { modelId: stored.modelId, effort: stored.effort },
      ...(storage && { storage: { ...storage, resume } }),
    });

    this.#live.set(id, live);
    // An older conversation still has the default title: it takes one from its history now.
    const reopened = withTitleFromHistory({ stored, live, messages });

    // One still on the default title (no prompt yet, or no user message) is titled by its next prompt.
    this.#inputs.open({ id, live, restored, titleSource: reopened.titleSource });
    keeper?.begin({ ...reopened, status: 'open' });
    keeper?.resumeWith({ logged, messages, agents: read.agents });
    announceChannelFailures({
      live,
      ...repaired,
      onUnpublished: this.#storages.unpublished(id),
    });

    return id;
  }

  /**
   * The stored conversations, oldest first, as the store lists them, except that one marked open
   * which no live conversation here owns is `interrupted`: the process that kept it ended. With
   * `search`, only those whose title has it, ignoring case: the index holds no more than that, and
   * reading every history to search it would make listing as slow as the history is long.
   * `workspace` and `profile` keep only the conversations of that folder or that profile.
   */
  async listStored(filters: StoredListFilters = {}): Promise<StoredConversation[]> {
    return this.#storedOps.list(filters);
  }

  /** The conversation `id`, or a `not_found` error. */
  get(id: ConversationId): LiveConversation {
    return requireLive({ live: this.#live, id });
  }

  /**
   * Every live conversation, oldest first: its main session's title and start, and whether a
   * prompt runs now. For a UI that joins a conversation another UI started.
   */
  list(): ConversationSummary[] {
    return [...this.#live].map(([id, live]) => summaryOf({ id, live }));
  }

  /**
   * What conversation `id`'s run is: its summary, and the workspace, models and trust its app
   * reports, and the permission mode its workspace has now. `not_found` when no conversation has
   * the id.
   */
  async details(id: ConversationId): Promise<ConversationDetails> {
    return detailsOf({ id, live: this.get(id) });
  }

  /**
   * Switches conversation `id` to the model `modelId` from its next model call, or throws
   * `unknown_model`. The main session records it (`session_model`) and a kept conversation's
   * index follows, so reopening finds the model last used. Only this conversation changes: no
   * other conversation, and no sub-agent, is on a different model because of it.
   */
  async useModel(params: {
    id: ConversationId;
    modelId: ModelId;
    effort?: ModelEffort;
  }): Promise<void> {
    const { id, modelId, effort } = params;

    return this.#modelChanges.run({
      id,
      change: () =>
        switchModel({ id, live: this.get(id), keepers: this.#keepers, modelId, effort }),
    });
  }

  /**
   * Gives live conversation `id` the title `title`, as a client chose it: its main session records
   * it, a kept conversation's index follows (so a reopen finds it), and no automatic title (its
   * first prompt's, a reopen's) ever replaces it. Throws `bad_request` for a title that is not
   * one line of plain text, not blank, with no invisible character, and at most
   * `MAX_CONVERSATION_TITLE_CHARS` characters: it is refused, never rewritten, and the message
   * does not repeat it. `not_found` when no conversation is live under the id. The last of two
   * renames wins.
   */
  rename(params: { id: ConversationId; title: string }): void {
    const title = validTitleOf(params.title);

    renameConversation({ id: params.id, live: this.get(params.id), keepers: this.#keepers, title });
    this.#inputs.setTitleSource({ id: params.id, source: 'user' });
  }

  /**
   * Sends the next prompt: runs the skills it mentions or picks (when the conversation has
   * skills), then starts it. Its events are the caller's to iterate; the combined stream has them
   * too. Throws `session_running` while another runs, `unknown_skill` for a picked skill no one
   * has, and `storage_failed` when the conversation can no longer be kept (it would carry on
   * unrecorded), before anything starts.
   */
  async send(params: {
    id: ConversationId;
    prompt: SendPromptRequest;
    signal?: AbortSignal | undefined;
  }): Promise<SentPrompt> {
    return this.#inputs.send({ ...params, live: this.get(params.id) });
  }

  /**
   * Sends the next prompt and answers at once: it starts when nothing runs and nothing waits, or
   * waits in the conversation's queue, which starts it when what runs has ended. Either way the
   * conversation reads its run, so its entries reach clients on the stream whoever follows it.
   * Throws as `send` does for a prompt that starts, and `cannot_queue` for one that must wait but
   * cannot: one that picks skills as `parts`, one too long for the queue, one with more files
   * than the queue may hold, or a full queue. The answer names the agent node whose channel
   * carries the run, and the message a prompt that started became.
   *
   * A prompt may carry `attachments` (inline base64, or a reference to a file of this
   * conversation). They are checked and stored before anything else happens, whether the prompt
   * starts or waits: one that cannot be kept (a type the run does not take, bytes that are not the
   * type they claim, the quota, a reference of another conversation, too many or too large, an
   * aborted `signal`) rejects the call with an `AttachmentError` before any history entry, stream
   * entry or run exists. A queued line holds the references from then on, never the bytes.
   */
  async submit(
    params: Omit<Parameters<ConversationInputs['submit']>[0], 'live'>,
  ): Promise<PromptSent> {
    return this.#inputs.submit({ ...params, live: this.get(params.id) });
  }

  /**
   * Stores one file uploaded to conversation `id` and returns its reference, as the prompt's
   * attachments are stored (same gate, type check, facts from the bytes, quota), and the file stays
   * with the conversation whether or not a prompt ever names it. `read` supplies the whole body
   * through a bounded reader stage (one body per conversation at a time, `MAX_CONCURRENT_BODY_READS`
   * in all) and only then does the upload take its ingest turn, so a slow body never holds an
   * ingest slot or the conversation's turn. `signal` is the request's: when it aborts, in a line,
   * while reading or while storing, nothing is kept and the call rejects with `bad_request`.
   * Throws `not_found` for a conversation that is not live, `storage_failed` for one whose storage
   * failed (as `send` does), `busy` when the conversation or the host holds as many uploads as it
   * takes (before `read`), `bad_request` for a conversation that keeps no attachments (before
   * `read`) and an `AttachmentError` (`unsupported_type` before `read` is called,
   * `invalid_attachment`, `quota_exceeded`, `unavailable`) for a file that cannot be kept.
   */
  async uploadAttachment(params: Omit<Parameters<ConversationInputs['upload']>[0], 'live'>) {
    return this.#inputs.upload({ ...params, live: this.get(params.id) });
  }

  /** Asks conversation `id`'s running prompt to end at its completion point; false if none runs. */
  yieldPrompt(id: ConversationId): boolean {
    this.#health.assertHealthy(id);

    return this.get(id).conversation.yieldPrompt();
  }

  /** Stops conversation `id`'s running prompt, if one runs; its history stays valid. */
  stop(id: ConversationId): void {
    // Also stops a run the conversation started itself, which no `send` owns.
    this.get(id).conversation.stop();
    this.#inputs.stop(id);
  }

  /**
   * Cancels node `node` of conversation `id`, whatever its kind: a command or a service is killed,
   * a sub-agent stopped, and the main agent stopped as `stop` does. Waits until the process has
   * exited, for at most `NODE_CANCEL_WAIT_MS`: `ended` says whether it had. The main agent is only
   * signalled, so its `ended` is false. Throws `not_found` for a node the conversation never had,
   * `node_ended` for one that has ended or was released, including a node of an earlier life of a
   * reopened conversation, and `bad_request` for a kind nothing can cancel.
   */
  async cancelNode(params: { id: ConversationId; node: string }): Promise<NodeCancelResult> {
    return await cancelNode({
      live: this.get(params.id),
      node: params.node,
      stopMain: () => this.stop(params.id),
      cancelWaitMs: this.#cancelWaitMs,
    });
  }

  /**
   * Sends `text` to node `node` of conversation `id` as the user: the main agent takes it at its
   * next model call. Throws as `cancelNode` does, and `bad_request` for a node that is no agent
   * and for a sub-agent, which only the agent that started it may message.
   */
  messageNode(params: { id: ConversationId; node: string; text: string }): void {
    messageNode({ live: this.get(params.id), node: params.node, text: params.text });
  }

  /** Answers a waiting approval of conversation `id`; throws for one that isn't waiting. */
  answer(params: { id: ConversationId; approval: ApprovalId; response: ApprovalResponse }): void {
    const { id, approval, response } = params;

    this.get(id).harness.approvals.respond({ id: approval, response });
  }

  /**
   * The lines waiting in conversation `id`'s queue, oldest first. Pending input is outside
   * history, model input and summaries; with a store it survives a restart, and reopening a
   * conversation never sends it. `not_found` when the conversation is not live.
   */
  async queue(id: ConversationId): Promise<string[]> {
    // The queue of a conversation that is not live is `not_found`.
    return this.#inputs.lines(id);
  }

  /**
   * The lines waiting in conversation `id` and, when any has files, the references of each line's
   * files (`queuedAttachments`, one list per line). `not_found` when the conversation is not live.
   */
  async queuedPrompts(id: ConversationId): Promise<QueuedPrompts> {
    return this.#inputs.view(id);
  }

  /**
   * Replaces conversation `id`'s queued lines, whole: they start in their new order. A line keeps
   * its files by naming them again in `queuedAttachments` (one list per line); a line left out is
   * removed, and the files it freshly stored are deleted unless another line or a message names
   * them (a restored line's files are not). Each reference is looked up in this conversation's
   * store (`not_found` for another's), so what a client sends of a file is only its reference.
   * `bad_request` for a queue that does not fit.
   */
  async setQueue(params: {
    id: ConversationId;
    queued: readonly string[];
    queuedAttachments?: QueuedPrompts['queuedAttachments'];
  }): Promise<void> {
    await this.#inputs.edit({ ...params, live: this.get(params.id) });
  }

  /** The history so far, valid to continue from. */
  messages(id: ConversationId): readonly HistoryMessage[] {
    return this.get(id).conversation.messages;
  }

  /**
   * The skills a prompt in conversation `id` can run, all or those `search` matches (name or
   * description, ignoring case): none when it has no skills.
   */
  async skills(params: {
    id: ConversationId;
    search?: string | undefined;
    signal?: AbortSignal;
  }): Promise<SkillInfo[]> {
    return skillsOf({ ...params, live: this.get(params.id) });
  }

  /**
   * Opens a subscription to the node channels `request` names in conversation `id`: the stored
   * history each position asks for, then what is stored from then on (see `SubscriptionHub`).
   * `not_found` when no conversation has the id, and, as `ConversationsError`, for a channel it
   * does not have, whatever the reason; a request it cannot serve is a `SubscriptionError`. An
   * aborted `signal` stops the reading of history, which rejects with its reason. The caller
   * closes what it gets.
   */
  async subscribe(params: {
    id: ConversationId;
    request: SubscribeRequest;
    signal?: AbortSignal | undefined;
  }): Promise<Subscription> {
    return this.#subscriptions.open({ ...params, live: this.get(params.id) });
  }

  /**
   * The page of entries just before a cursor on a channel that numbers its entries in conversation
   * `id`, oldest first: how a client that replayed only the end of a long history reads the rest
   * (see `SubscriptionHub.page` for what it refuses). `not_found` when no conversation has the id.
   */
  historyPage(
    params: Omit<Parameters<SubscriptionHub['page']>[0], 'live'>,
  ): ReturnType<SubscriptionHub['page']> {
    return this.#subscriptions.page({ ...params, live: this.get(params.id) });
  }

  /**
   * The tree of conversation `id` as it stands, with the cursor to follow the tree channel from
   * (subscribe to `tree` after it): every node, ended ones included, and every approval waiting. A
   * client that starts from it and follows from that cursor has what one that replayed the channel
   * has. `not_found` when the conversation is not live or keeps no tree, and `storage_failed` when
   * its tree channel could not be stored.
   */
  async tree(id: ConversationId): Promise<TreeSnapshot> {
    return snapshotOfChannel({ channel: this.get(id).harness.treeChannel, name: 'tree' });
  }

  /**
   * What conversation `id` has used as it stands: the total of every model call and each node's
   * own, with the cursor to follow the usage channel from (subscribe to `usage` after it). A client
   * that starts from it and follows from that cursor has what one that replayed the channel has.
   * `not_found` when the conversation is not live or keeps no usage, and `storage_failed` when its
   * usage channel could not be stored.
   */
  async usage(id: ConversationId): Promise<UsageSnapshot> {
    return snapshotOfChannel({ channel: this.get(id).harness.usageChannel, name: 'usage' });
  }

  /**
   * Closes conversation `id`: stops its prompt, tasks and processes. It is gone after, but a host
   * with a store keeps it as `closed`, to be listed and reopened.
   */
  async close(id: ConversationId): Promise<void> {
    const live = this.get(id);
    const keeper = this.#keepers.get(id);

    // Gone first, so its queue starts nothing more; its lines stay stored with it.
    this.#live.delete(id);
    this.#inputs.close(id);

    try {
      // Until it has written everything, a reopen waits for it (see `reopen`).
      await this.#stored.close({ id, close: async () => closeLiveConversation({ live, keeper }) });
    } finally {
      // Whether or not closing worked: the conversation is gone, so a reopen builds a keeper of its
      // own and does not reuse one that may hold the failure that stopped it.
      this.#keepers.delete(id);
    }
  }

  /** Closes every conversation: for a host shutting down. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.#live.keys()].map((id) => this.close(id)));
  }
}
