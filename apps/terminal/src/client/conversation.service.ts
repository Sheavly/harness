import { watchTreeApprovals } from '@sheavly/client/approvals/watch-tree-approvals.helper';
import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import type { Attached, AttachedSource, EarlierCursors } from '@sheavly/client/attach/attach.types';
import { loadEarlier } from '@sheavly/client/attach/load-earlier.helper';
import { createClient } from '@sheavly/client/client/client.helper';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { watchTree } from '@sheavly/client/tree/watch-tree.helper';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import { watchViews } from '@sheavly/client/views/watch-views.helper';
import type { UploadFile } from '@sheavly/client/client/client.types';
import type {
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { ApprovalId, ApprovalResponse } from '@sheavly/protocol/approval/approval.types';
import type { ClientHistoryMessage, HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import type { ProfileId } from '@sheavly/protocol/profile/profile.types';
import type { ConversationDetails, ConversationId } from '@sheavly/protocol/server/server.types';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { backgroundOf, sameBackground } from './background.utils.js';
import { captureChannels } from './capture-feed.helper.js';
import type {
  AskedApproval,
  Backend,
  Background,
  CapturedChannels,
  MainUsage,
  ViewsWatch,
} from './client.types.js';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { sourcePortOf } from './source-port.helper.js';
import { watchTranscript } from './transcript-feed.helper.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import { watchMainUsage } from './usage-feed.helper.js';

type Client = ReturnType<typeof createClient>;

function clientFor(backend: Backend): Client {
  return createClient({
    url: backend.url,
    token: backend.token,
    ...(backend.fetch && { fetch: backend.fetch }),
    ...(backend.reconnect && { reconnect: backend.reconnect }),
  });
}

/**
 * One conversation on a backend, as the terminal drives it: started (or continued from saved
 * `messages`) on `open`, then prompts sent and their entries read, over HTTP only, through the
 * client built from the API's routes. The background work still running is read from the
 * conversation's tree once `watchBackground` follows it, for the status line to show. A refused
 * request throws `RefusedError`.
 */
export class RemoteConversation {
  readonly #client: Client;
  /** The tree as `watchBackground` last saw it: empty until it follows it. */
  #tree: TreeView = emptyTree();

  private constructor(
    client: Client,
    readonly id: ConversationId,
  ) {
    this.#client = client;
  }

  /** Starts a conversation on `backend`, empty or continuing `messages`. */
  static async open(params: {
    backend: Backend;
    messages?: ClientHistoryMessage[];
    workspace?: string;
    /** The model to start on, by id or name; the profile's own choice when omitted. */
    model?: string | undefined;
    /** The reasoning effort to start on, for this conversation only; the profile's own when omitted. */
    effort?: ModelEffort | undefined;
    /** The profile to start on; the workspace's binding, else the default, when omitted. */
    profile?: ProfileId | undefined;
  }): Promise<RemoteConversation> {
    const { backend, messages, workspace, model, effort, profile } = params;
    const client = clientFor(backend);
    const { id } = await client.call('startConversation', {
      body: {
        ...(messages && { messages }),
        ...(workspace && { workspace }),
        ...(model && { model }),
        ...(effort && { effort }),
        ...(profile && { profile }),
      },
    });

    return new RemoteConversation(client, id);
  }

  /** Reopens a saved conversation under its original id, history, workspace and model selection. */
  static async reopen(params: {
    backend: Backend;
    id: ConversationId;
  }): Promise<RemoteConversation> {
    const client = clientFor(params.backend);
    const { id } = await client.call('reopenConversation', { id: params.id });

    return new RemoteConversation(client, id);
  }

  /**
   * Takes hold of the conversation `id` when it is live, as it is: nothing is reopened, started or
   * taken over from a front end attached to it. Undefined when it is not live (`not_found`: a
   * stored one is reopened, not joined); any other refusal throws.
   */
  static async join(params: {
    backend: Backend;
    id: ConversationId;
  }): Promise<RemoteConversation | undefined> {
    const client = clientFor(params.backend);

    try {
      await client.call('getConversation', { id: params.id });
    } catch (caughtError) {
      if (caughtError instanceof RefusedError && caughtError.code === 'not_found') return undefined;

      throw caughtError;
    }

    return new RemoteConversation(client, params.id);
  }

  /**
   * A handle on the conversation `id` that asks the backend nothing: for a reader that learns the
   * conversation is not live from the channels it follows, and has no request to leave open.
   */
  static at(params: { backend: Backend; id: ConversationId }): RemoteConversation {
    return new RemoteConversation(clientFor(params.backend), params.id);
  }

  /** Reopens this conversation from its saved history, which a live one answers with no change. */
  async reopenStored(): Promise<void> {
    await this.#client.call('reopenConversation', { id: this.id });
  }

  /**
   * The conversation read from its start, then followed (`attachChannels`): the merged history to
   * draw, and what happens next. It reopens and closes nothing; a conversation that is not live is
   * a `RefusedError` `not_found`.
   */
  attachChannels(signal: AbortSignal): Promise<Attached> {
    return attachChannels({ client: this.#client, id: this.id, signal });
  }

  /**
   * The entries before what `attachChannels` replayed from a tail, a page at a time
   * (`loadEarlier`): `earlier` and `tree` are the ones `Attached` held, or the last call gave back.
   */
  loadEarlier(params: {
    earlier: EarlierCursors;
    tree: TreeView;
    signal: AbortSignal;
  }): ReturnType<typeof loadEarlier> {
    return loadEarlier({ client: this.#client, id: this.id, ...params });
  }

  /**
   * The conversation followed through its channel subscriptions (`captureChannels`): the tree's and
   * each node's, from their start, every entry told to `onEntry` in the order it arrives, for a run
   * to record. It reopens and closes nothing and answers no approval.
   */
  captureChannels(params: {
    onEntry: (entry: AttachedSource) => void;
    onLive?: (frame: LiveFrame) => void;
    signal: AbortSignal;
  }): Promise<CapturedChannels> {
    return captureChannels({ client: this.#client, id: this.id, ...params });
  }

  /** How many background nodes the tree says still run: commands, sub-agents and services. */
  get runningTasks(): number {
    const { tasks, agents, services } = this.background;

    return tasks + agents + services;
  }

  /**
   * The background work the tree says still runs: sub-agents, services, and everything else (a
   * command). None until `watchBackground` has followed the tree.
   */
  get background(): Background {
    return backgroundOf(this.#tree);
  }

  /**
   * Follows the conversation's tree and tells `listener` the background work whenever it changes
   * (not when only something else in the tree does). The tree is the one source: a node that is
   * running and has a parent is work in the background of the main agent, and it is counted from
   * its opening to its end, however the prompt that started it was sent, with nothing to
   * deduplicate between streams. Resolves once the backend accepted the connection, which is when
   * the counts start to be true; `ended` resolves when `signal` aborts and rejects when the tree
   * can no longer be followed (a conversation that was closed, a refusal, a stream that was lost).
   */
  async watchBackground(params: {
    listener: (background: Background) => void;
    signal: AbortSignal;
  }): Promise<{ ended: Promise<void> }> {
    const { listener, signal } = params;
    let told = this.background;
    const watch = await watchTree({
      client: this.#client,
      id: this.id,
      signal,
      onChange: (tree) => {
        this.#tree = tree;

        const now = this.background;

        if (sameBackground({ a: now, b: told })) return;

        told = now;
        listener(now);
      },
    });

    return { ended: watch.ended };
  }

  /**
   * Follows the usage the backend counts (`watchMainUsage`) and tells `onChange` the whole
   * conversation's figures and how full the main agent's context is, from the usage as it stands
   * and at each change: each call replaces the last, and nothing is summed here. Resolves once the
   * backend accepted the connection; `ended` resolves when `signal` aborts and rejects when the usage
   * can no longer be followed (a conversation that was closed, a refusal, a stream that was lost).
   * Rejects with `NoMainAgentError` when the conversation has no main agent.
   */
  watchUsage(params: {
    onChange: (usage: MainUsage) => void;
    signal: AbortSignal;
  }): Promise<{ ended: Promise<void> }> {
    return watchMainUsage({ client: this.#client, id: this.id, ...params });
  }

  /**
   * Follows the conversation's views (the client's `watchViews`): `onFrame` is told each snapshot
   * and entry it took, in order, for a UI runtime to fold (`viewFeedOf` wires it). Resolves once
   * the backend accepted the connection; `ended` resolves when `signal` aborts or the channel ends
   * and rejects when the views can no longer be followed (a conversation that was closed, too many
   * resyncs, a stream that was lost). Rejects with `RefusedError` `not_found` when the backend has
   * no views channel.
   */
  watchViews(params: {
    onFrame: (event: ViewsFrameEvent) => void;
    signal: AbortSignal;
  }): Promise<ViewsWatch> {
    return watchViews({
      client: this.#client,
      id: this.id,
      onChange: () => undefined,
      ...params,
    });
  }

  /**
   * The live sources of this conversation for a UI runtime to follow (`sourcePortOf`): a node's
   * output and an extension node's entries, each read through the node's channel only while a
   * source is followed.
   */
  sourcePort(): SourcePort {
    return sourcePortOf({ client: this.#client, id: this.id });
  }

  /** The conversation's details; a `signal` that aborts cancels the request. */
  details(signal?: AbortSignal): Promise<ConversationDetails> {
    return this.#client.call('getConversation', { id: this.id, ...(signal && { signal }) });
  }

  /** The skills a prompt can run, all or those `search` matches (name or description). */
  async skills(search?: string): Promise<SkillInfo[]> {
    const body = search ? { search } : {};

    return (await this.#client.call('querySkills', { id: this.id, body })).skills;
  }

  /** The history so far: it is saved, and continued from. */
  async messages(): Promise<HistoryMessage[]> {
    return (await this.#client.call('getMessages', { id: this.id })).messages;
  }

  /** The lines kept as queued behind a prompt, oldest first: pending input, outside the history. */
  async queue(): Promise<string[]> {
    return (await this.#client.call('getQueue', { id: this.id })).queued;
  }

  /** Keeps `queued` as the conversation's pending lines, replacing what was kept. */
  setQueue(queued: readonly string[]): Promise<void> {
    return this.#client.send('setQueue', { id: this.id, body: { queued: [...queued] } });
  }

  /** Switches to the model with this id, from the next model call; false when the conversation hasn't it. */
  async useModel(modelId: ModelId, effort?: ModelEffort): Promise<boolean> {
    try {
      await this.#client.send('switchModel', {
        id: this.id,
        body: { id: modelId, ...(effort && { effort }) },
      });
    } catch (caughtError) {
      // Only "no such model" is the user's to fix with another model; anything else is a failure.
      if (caughtError instanceof RefusedError && caughtError.code === 'unknown_model') {
        return false;
      }

      throw caughtError;
    }

    return true;
  }

  /**
   * Sends `text` to the conversation, which starts it at once or keeps it in its own queue behind
   * what runs (a prompt, or a run it started itself); the answer says which, with the lines
   * waiting. The run's entries come only on the conversation's channels (`watchTranscript`,
   * `captureChannels`). `attachments` are files sent with the text, inline or uploaded references
   * (`inlineAttachment`), a queued line's included. Throws
   * `RefusedError` for a send the backend refused (`cannot_queue`, `unknown_skill`, ...).
   */
  submit(text: string, attachments?: readonly AttachmentInput[]): Promise<PromptSent> {
    return this.#client.call('sendPrompt', {
      id: this.id,
      body: {
        text,
        ...(attachments && attachments.length > 0 && { attachments: [...attachments] }),
      },
    });
  }

  /**
   * Uploads `file` to the conversation, which checks it as an attachment and keeps it, and answers
   * its record: a message names it by that reference (`attachmentReference`), so a file too large
   * to travel inside the prompt is sent this way. Throws `AttachmentRefusedError` when the backend
   * refuses the file (`unsupported_type`, `invalid_attachment`, `payload_too_large`,
   * `quota_exceeded`), and `RefusedError` for any other refusal.
   */
  upload(params: { file: UploadFile; signal?: AbortSignal }): Promise<StoredAttachment> {
    return this.#client.upload('uploadAttachment', {
      id: this.id,
      file: params.file,
      ...(params.signal && { signal: params.signal }),
    });
  }

  /** Stops whatever the conversation runs now, a prompt or a run it started itself. */
  stop(): Promise<void> {
    return this.#client.send('stopPrompt', { id: this.id });
  }

  /**
   * Tells `onItem` what a chat shows of the conversation, from its tree channel and its main
   * agent's channel (`watchTranscript`): the notices, the sub-agents, and the main agent's runs and
   * events, from now on. Items of one channel are in order, between the two no order is defined.
   * It is what a chat reads from the conversation's channels. Resolves once both
   * connections are accepted: send the first prompt after it. `ended` resolves when `signal` aborts
   * or either channel ends, and rejects when a channel fails or is refused, the conversation has no
   * main agent, or `onItem` throws.
   */
  watchTranscript(params: {
    onItem: (item: ChatItem) => void;
    signal: AbortSignal;
  }): Promise<{ ended: Promise<void> }> {
    return watchTranscript({ client: this.#client, id: this.id, ...params });
  }

  /**
   * Answers the conversation's approvals through its tree channel: while the returned `ended` runs,
   * a command that needs one waits for the user instead of being refused at once. `onApproval` hears
   * each approval once when it shows in the tree (one already waiting when this connects included),
   * with the sub-agent that asked it, and `onGone` hears each one that no longer waits (answered by
   * this UI or another, or given up on).
   *
   * Resolves once the backend has accepted the connection, which is when it counts: an approval
   * asked before that is refused on the spot, so send the first prompt only after this resolves.
   * A dropped connection is resumed and tells nothing twice. `ended` resolves when `signal` aborts
   * and rejects when the tree channel fails (the conversation was closed), is refused or lost.
   */
  watchApprovals(params: {
    onApproval: (asked: AskedApproval) => void;
    onGone: (id: ApprovalId) => void;
    signal: AbortSignal;
  }): Promise<{ ended: Promise<void> }> {
    const { onApproval, onGone, signal } = params;

    return watchTreeApprovals({
      client: this.#client,
      id: this.id,
      signal,
      onGone,
      onApproval: ({ request, asker }) => {
        // Only a sub-agent is named: the main agent's approvals need no name.
        const subAgent =
          asker?.kind === 'agent' && asker.parent !== undefined
            ? { title: asker.title }
            : undefined;

        onApproval({ request, ...(subAgent && { asker: subAgent }) });
      },
    });
  }

  /** Answers a waiting approval. `unknown_approval` when it is gone: someone answered first. */
  answerApproval(params: { approval: ApprovalId; response: ApprovalResponse }): Promise<void> {
    return this.#client.send('answerApproval', {
      id: this.id,
      approval: params.approval,
      body: { response: params.response },
    });
  }

  /** Closes it on the backend: its prompts, background tasks and processes stop. */
  close(): Promise<void> {
    return this.#client.send('closeConversation', { id: this.id });
  }
}
