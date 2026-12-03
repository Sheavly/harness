import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import type { ConversationId, SendPromptRequest } from '@sheavly/protocol/server/server.types';
import { mintMessageId } from '../conversation/message-id.helper.js';
import { ConversationsError } from '../errors/conversations.errors.js';
import { ingestPromptAttachments } from './attachments.helper.js';
import type {
  LiveConversation,
  PromptFailure,
  QueuedEntry,
  QueueView,
  SentPrompt,
  TitleSource,
} from './conversations.types.js';
import { prepareForSend, refuseOverlappingSend, releaseOnAbort } from './prompt.helper.js';
import { PromptQueue } from './prompt-queue.service.js';
import { publishQueueUpdate } from './queue-notices.helper.js';
import { ConversationQueues } from './queues.service.js';
import { noteRunStartedByPrompt, promptDisplayOf, promptTextOf } from './run-start.helper.js';
import { announceStorageFailure } from './storage.helper.js';
import { titleSessionFrom } from './titling.helper.js';

/** How a conversation's storage is checked before a prompt: `Conversations` owns the keepers. */
type StorageChecks = {
  /** Resolves once what the conversation has written so far (its index first) is stored. */
  settled: (id: ConversationId) => Promise<void>;
  /** Whether a write of conversation `id` has failed. */
  failed: (id: ConversationId) => boolean;
  /** Tries the failed writes again. */
  recover: (id: ConversationId) => Promise<void>;
  /** Throws `storage_failed` when the conversation can no longer be kept. */
  assertHealthy: (id: ConversationId) => void;
};

/**
 * What a send is given; `onStarted` is told once the prompt runs, before its run's events.
 * `messageId` is the id the prompt was accepted with: the user message has it, and none is made
 * when it is given. `stored` are the prompt's attachments when they were stored already (a queued
 * line's, at enqueue): they are used as they are and `prompt.attachments` is not read again.
 */
type SendParams = {
  id: ConversationId;
  live: LiveConversation;
  prompt: SendPromptRequest;
  stored?: readonly StoredAttachment[] | undefined;
  messageId?: MessageId | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Stops the storing of the prompt's files only, never its run: a request that is answered at once
   * (`submit`) ends long before its run does.
   */
  ingestSignal?: AbortSignal | undefined;
  onStarted?: ((attachments: readonly StoredAttachment[]) => void) | undefined;
};

/**
 * What comes into each live conversation: the prompt being prepared and its stop switch, and the
 * lines waiting in its queue (`PromptQueue`, kept by `ConversationQueues`). A conversation is free
 * when nothing runs in it and no prompt is being prepared: `submit` starts a prompt then, and
 * queues it otherwise. A prompt `submit` or the queue starts is read here, so it runs whoever
 * follows the stream.
 */
export class ConversationInputs {
  readonly #queues: ConversationQueues;
  readonly #lines = new Map<ConversationId, PromptQueue>();
  /** The writes a closed conversation's queue had not finished, which its reopen waits for. */
  readonly #closing = new Map<ConversationId, Promise<void>>();
  /** A prompt still being prepared (its skills), until it starts or fails. */
  readonly #preparing = new Map<ConversationId, Promise<void>>();
  /** Each conversation's running prompt's stop switch. */
  readonly #running = new Map<ConversationId, AbortController>();
  /**
   * Where each live conversation's title came from. A first prompt titles only one still on
   * `default`. Every prompt goes through `#send`, which a conversation runs one at a time, so a
   * check and a change here do not race.
   */
  readonly #titleSources = new Map<ConversationId, TitleSource>();
  readonly #storage: StorageChecks;
  readonly #keepTitle: (params: { id: ConversationId; title: string }) => void;
  readonly #onPromptFailure: ((failure: PromptFailure) => void) | undefined;

  constructor(params: {
    store: ConversationStore | undefined;
    storage: StorageChecks;
    /** Keeps the title a conversation took from its first prompt where the conversation is kept. */
    keepTitle: (params: { id: ConversationId; title: string }) => void;
    onPromptFailure?: ((failure: PromptFailure) => void) | undefined;
  }) {
    this.#queues = new ConversationQueues({ store: params.store });
    this.#storage = params.storage;
    this.#keepTitle = params.keepTitle;
    this.#onPromptFailure = params.onPromptFailure;
  }

  /**
   * The lines kept for conversation `id`, for a reopen to read before it goes live: read once the
   * queue it had before its close has finished writing, so a late write cannot overwrite the next.
   */
  async stored(id: ConversationId): Promise<QueuedEntry[]> {
    await this.#closing.get(id);
    this.#closing.delete(id);

    return this.#queues.read(id);
  }

  /**
   * Gives conversation `id`, now live as `live`, its queue: `restored` lines wait, parked. Its
   * first prompt titles it only while its `titleSource` is `default`: not a reopened one that has
   * a title, one that started from messages, or one a user named.
   */
  open(params: {
    id: ConversationId;
    live: LiveConversation;
    restored: readonly QueuedEntry[];
    titleSource: TitleSource;
  }): void {
    const { id, live, restored, titleSource } = params;
    const queue: PromptQueue = new PromptQueue({
      restored,
      conversation: live.conversation,
      preparing: () => this.#preparing.get(id),
      // Its files were stored when it was queued: they go to the run as references, not again.
      start: async ({ text, attachments, messageId, taken }) => {
        await this.#startLine({
          id,
          live,
          prompt: { text },
          stored: attachments,
          messageId,
          left: taken,
        });
      },
      publish: (update) => publishQueueUpdate({ live, update }),
      keep: (lines) => this.#queues.replace({ id, lines }),
      onStoreFailure: (failure) => announceStorageFailure({ live, failure }),
      onStartFailure: (error) => this.#onPromptFailure?.({ id, error }),
      // Closed, or closed and reopened: either way this queue starts nothing more.
      closed: () => this.#lines.get(id) !== queue,
    });

    this.#lines.set(id, queue);
    this.#titleSources.set(id, titleSource);
  }

  /** Records where live conversation `id`'s title came from; a conversation closed meanwhile is left out. */
  setTitleSource(params: { id: ConversationId; source: TitleSource }): void {
    if (this.#titleSources.has(params.id)) this.#titleSources.set(params.id, params.source);
  }

  /** Stops conversation `id`'s prompt as it closes, and forgets its queue: its lines stay stored. */
  close(id: ConversationId): void {
    const queue = this.#lines.get(id);

    if (queue) this.#closing.set(id, queue.settled());
    this.#lines.delete(id);
    this.#titleSources.delete(id);
    this.stop(id);
  }

  /** Stops the prompt conversation `id` prepares or runs, if any. */
  stop(id: ConversationId): void {
    this.#running.get(id)?.abort();
  }

  /** See `Conversations.send`. */
  send(params: Omit<SendParams, 'onStarted'>): Promise<SentPrompt> {
    return this.#send(params);
  }

  /** See `Conversations.submit`. */
  async submit(params: {
    id: ConversationId;
    live: LiveConversation;
    prompt: SendPromptRequest;
    signal?: AbortSignal | undefined;
  }): Promise<PromptSent> {
    const { id, live, prompt, signal } = params;
    const queue = this.#queueOf(id);
    const { harness } = live;
    // The agent whose channel carries the run: the main agent's, which every prompt runs on.
    const node = harness.sessions.nodeIdOf(harness.mainSession.id);

    if (node === undefined) {
      throw new ConversationsError({
        reason: 'not_found',
        message: `Conversation ${id} has no main agent node: it was closed`,
      });
    }

    if (live.conversation.state === 'idle' && !this.#preparing.has(id) && !queue.busy) {
      const messageId = mintMessageId();

      await this.#startLine({
        id,
        live,
        prompt,
        messageId,
        ingestSignal: signal,
        left: () => queue.view,
      });

      // Lines sent while this one prepared its skills wait behind it: the answer says so.
      return { status: 'started', node, messageId, ...queue.view };
    }

    if (!('text' in prompt)) {
      throw new ConversationsError({
        reason: 'cannot_queue',
        message:
          'A prompt that picks skills cannot wait in the queue, and something runs or waits ahead of it: send it as text, or once nothing does',
      });
    }

    this.#storage.assertHealthy(id);

    // A line that cannot wait is refused before its files are stored, and its files are stored now,
    // not when it starts: the queue holds references, and a file the type or the quota refuses
    // fails the sender here, while they are there to hear it.
    queue.refuseIfFull({ text: prompt.text, attachments: prompt.attachments?.length ?? 0 });

    const attachments = await ingestPromptAttachments({
      live,
      inputs: prompt.attachments,
      signal,
      ready: () => this.#storage.settled(id),
    });
    const added = await queue.add({ text: prompt.text, attachments });

    return { status: 'queued', node, messageId: added.messageId, ...added.queue };
  }

  /** The lines waiting in conversation `id`, oldest first. */
  lines(id: ConversationId): string[] {
    return this.#queueOf(id).lines;
  }

  /** The lines waiting in conversation `id` with the attachments of each. */
  view(id: ConversationId): QueueView {
    return this.#queueOf(id).view;
  }

  /** Replaces conversation `id`'s waiting lines, whole: they start in their new order. */
  replace(params: { id: ConversationId; next: readonly QueuedEntry[] }): Promise<void> {
    return this.#queueOf(params.id).replace(params.next);
  }

  #queueOf(id: ConversationId): PromptQueue {
    const queue = this.#lines.get(id);

    if (!queue) {
      throw new ConversationsError({
        reason: 'not_found',
        message: `No conversation ${id}: it was closed, or never started`,
      });
    }

    return queue;
  }

  /**
   * Marks the prompt as being prepared from before its first await, so a `submit` meanwhile finds
   * the conversation busy, and refuses a second at once: it must not take over the stop switch.
   */
  async #send(params: SendParams): Promise<SentPrompt> {
    const { id, live } = params;

    if (this.#preparing.has(id)) refuseOverlappingSend(live.harness.mainSession.id);

    const settled = Promise.withResolvers<undefined>();

    this.#preparing.set(id, settled.promise);
    // Work finishing while skills are prepared must not start a wake the prompt then waits for:
    // the prompt delivers it.
    live.conversation.deferWakes(true);

    try {
      return await this.#prepareAndStart(params);
    } finally {
      this.#preparing.delete(id);
      settled.resolve(undefined);
      this.#lines.get(id)?.syncWakes();
    }
  }

  async #prepareAndStart(params: SendParams): Promise<SentPrompt> {
    const { id, live, prompt, stored, messageId, signal, ingestSignal, onStarted } = params;
    const { conversation, skills } = live;

    // Awaited only after a failure: an await on a healthy conversation would open a gap before
    // the stop switch below is registered, and a stop arriving in it would be missed.
    if (this.#storage.failed(id)) await this.#storage.recover(id);

    this.#storage.assertHealthy(id);

    // A prompt that runs keeps its stop switch until it ends; a wake is settled below instead.
    if (conversation.state === 'prompt') refuseOverlappingSend(live.harness.mainSession.id);

    // Registered before preparing so a stop that arrives meanwhile reaches this prompt; it then
    // starts already aborted and ends as interrupted.
    const stop = new AbortController();
    const stopSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;

    this.#running.set(id, stop);
    // Cleared on a stop too: a caller that never reads the events would leave it for good.
    const release = releaseOnAbort({ signal: stopSignal, switches: this.#running, id, stop });

    // Nothing iterates `events` when a step throws, so the switch is released here.
    const { prepared, attachments, events } = await prepareForSend({
      prompt,
      skills,
      signal: stopSignal,
      assertHealthy: () => this.#storage.assertHealthy(id),
      // Before the conversation is touched, so a file that cannot be kept leaves no history entry.
      ingest: async () =>
        stored
          ? [...stored]
          : await ingestPromptAttachments({
              live,
              inputs: prompt.attachments,
              signal: ingestSignal ? AbortSignal.any([stopSignal, ingestSignal]) : stopSignal,
              ready: () => this.#storage.settled(id),
            }),
      settleWake: () => conversation.settleWake(),
      start: ({ prepared, attachments }) => {
        // The run's events come only once they are read, so this is told before any of them.
        const started = conversation.send(prepared.text, {
          signal: stopSignal,
          parts: prepared.parts,
          attachments,
          ...(messageId && { messageId }),
        });

        // Every user prompt that starts says so on its agent's channel, whoever sent it.
        noteRunStartedByPrompt({ live, prompt, attachments });
        this.#titleFromFirstPrompt({ id, live, prompt, attachments });
        onStarted?.(attachments);

        return started;
      },
      onFailure: release,
    });

    return {
      events: untilDone({ release, events }),
      text: prepared.text,
      ...(prepared.parts && { parts: prepared.parts }),
      ...(attachments.length > 0 && { attachments }),
    };
  }

  /**
   * Titles a conversation still on the `default` title from what the user typed, once: a title a
   * user chose is never replaced. A prompt with nothing to make a title of (only control
   * characters) leaves it untitled, so a later prompt may title it.
   */
  #titleFromFirstPrompt(params: {
    id: ConversationId;
    live: LiveConversation;
    prompt: SendPromptRequest;
    attachments: readonly StoredAttachment[];
  }): void {
    const { id, live, prompt, attachments } = params;

    if (this.#titleSources.get(id) !== 'default') return;

    // A prompt of only files is titled by them, never left blank.
    const title = titleSessionFrom({ live, typed: promptDisplayOf({ prompt, attachments }) });

    if (title === undefined) return;

    this.#titleSources.set(id, 'prompt');
    this.#keepTitle({ id, title });
  }

  /**
   * Starts `prompt` as the next prompt, says so on the stream (`prompt_started`, with the lines
   * `left` behind it as it starts, read then), and reads its run: nobody else does. The user
   * message the prompt becomes has `messageId`, the id it was accepted with.
   */
  async #startLine(params: {
    id: ConversationId;
    live: LiveConversation;
    prompt: SendPromptRequest;
    stored?: readonly StoredAttachment[] | undefined;
    messageId: MessageId;
    ingestSignal?: AbortSignal | undefined;
    left: () => QueueView;
  }): Promise<void> {
    const { id, live, prompt, messageId, left } = params;
    const text = promptTextOf(prompt);
    const { events } = await this.#send({
      ...params,
      onStarted: (attachments) => {
        publishQueueUpdate({
          live,
          update: {
            type: 'prompt_started',
            messageId,
            text,
            ...(attachments.length > 0 && { attachments: [...attachments] }),
            ...left(),
          },
        });
      },
    });

    void this.#readToEnd({ id, events });
  }

  /** Reads a run nobody else reads; a failed one is on the stream already, and the app logs it. */
  async #readToEnd(params: {
    id: ConversationId;
    events: AsyncIterable<AgentEvent>;
  }): Promise<void> {
    try {
      for await (const _event of params.events);
    } catch (caughtError) {
      // Nothing awaits this run: rethrowing would be an unhandled rejection that stops the host.
      this.#onPromptFailure?.({ id: params.id, error: caughtError });
    }
  }
}

/** The prompt's events, forgetting its stop switch once it ends, however it ends. */
async function* untilDone(params: { release: () => void; events: AsyncIterable<AgentEvent> }) {
  try {
    yield* params.events;
  } finally {
    params.release();
  }
}
