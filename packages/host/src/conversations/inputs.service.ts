import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import type {
  ConversationId,
  QueuedPrompts,
  SendPromptRequest,
} from '@sheavly/protocol/server/server.types';
import { mintMessageId } from '../conversation/message-id.helper.js';
import { ConversationsError } from '../errors/conversations.errors.js';
import { resolveEditedQueue, resolveQueuedFiles } from './attachments.helper.js';
import { freshRefsOf } from './attachments.utils.js';
import type {
  LiveConversation,
  PromptFailure,
  QueuedEntry,
  QueueView,
  SentPrompt,
  TitleSource,
} from './conversations.types.js';
import type { SendParams, StorageChecks } from './inputs.types.js';
import {
  prepareForSend,
  refuseOverlappingSend,
  releaseOnAbort,
  untilDone,
} from './prompt.helper.js';
import { PromptFiles } from './prompt-files.service.js';
import { announcePromptStarted } from './prompt-started.helper.js';
import { PromptQueue } from './prompt-queue.service.js';
import { queueLineWithFiles } from './queue-line.helper.js';
import { publishQueueUpdate } from './queue-notices.helper.js';
import { ConversationQueues } from './queues.service.js';
import { readToEnd, startPromptRun } from './prompt-run.helper.js';
import { promptTextOf } from './run-start.helper.js';
import { announceStorageFailure } from './storage.helper.js';
import { TitleSources } from './title-sources.service.js';

/**
 * What comes into each live conversation: the prompt being prepared and its stop switch, and the
 * lines waiting in its queue (`PromptQueue`, kept by `ConversationQueues`). A conversation is free
 * when nothing runs in it and no prompt is being prepared: `submit` starts a prompt then, and
 * queues it otherwise. A prompt `submit` or the queue starts is read here, so it runs whoever
 * follows the stream.
 */
export class ConversationInputs {
  readonly #queues: ConversationQueues;
  /** Where every prompt's files are stored, one conversation's at a time and a few at once in all. */
  readonly #files: PromptFiles;
  readonly #lines = new Map<ConversationId, PromptQueue>();
  /** The writes a closed conversation's queue had not finished, which its reopen waits for. */
  readonly #closing = new Map<ConversationId, Promise<void>>();
  /** A prompt still being prepared (its skills), until it starts or fails. */
  readonly #preparing = new Map<ConversationId, Promise<void>>();
  /** Each conversation's running prompt's stop switch. */
  readonly #running = new Map<ConversationId, AbortController>();
  readonly #titles: TitleSources;
  readonly #storage: StorageChecks;
  readonly #onPromptFailure: ((failure: PromptFailure) => void) | undefined;
  readonly #onUnpublished: (id: ConversationId) => void;

  constructor(params: {
    store: ConversationStore | undefined;
    storage: StorageChecks;
    /** Keeps the title a conversation took from its first prompt where the conversation is kept. */
    keepTitle: (params: { id: ConversationId; title: string }) => void;
    onPromptFailure?: ((failure: PromptFailure) => void) | undefined;
    /** Told, with the conversation's id, when a `storage_failed` announcement could not be published. */
    onUnpublished: (id: ConversationId) => void;
  }) {
    this.#onUnpublished = params.onUnpublished;
    this.#queues = new ConversationQueues({ store: params.store });
    this.#files = new PromptFiles({
      storage: params.storage,
      onFailure: params.onPromptFailure,
    });
    this.#storage = params.storage;
    this.#titles = new TitleSources({ keepTitle: params.keepTitle });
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
      // Its files were stored when it was queued: they go to the run as references, not again,
      // read from the store once more, since a queue read back from disk is only a file.
      start: async ({ text, attachments, messageId, taken }) => {
        await this.#startLine({
          id,
          live,
          prompt: { text },
          stored: await resolveQueuedFiles({ live, files: attachments }),
          messageId,
          left: taken,
        });
      },
      publish: (update) => publishQueueUpdate({ live, update }),
      keep: (lines) => this.#queues.replace({ id, lines }),
      discard: (refs) => this.#files.discard({ id, live, refs }),
      onStoreFailure: (failure) =>
        announceStorageFailure({ live, failure, onUnpublished: () => this.#onUnpublished(id) }),
      onStartFailure: (error) => this.#onPromptFailure?.({ id, error }),
      // Closed, or closed and reopened: either way this queue starts nothing more.
      closed: () => this.#lines.get(id) !== queue,
    });

    this.#lines.set(id, queue);
    this.#titles.open({ id, source: titleSource });
  }

  /** Records where live conversation `id`'s title came from; a conversation closed meanwhile is left out. */
  setTitleSource(params: { id: ConversationId; source: TitleSource }): void {
    this.#titles.set(params);
  }

  /** Stops conversation `id`'s prompt as it closes, and forgets its queue: its lines stay stored. */
  close(id: ConversationId): void {
    const queue = this.#lines.get(id);

    if (queue) this.#closing.set(id, queue.settled());
    this.#lines.delete(id);
    this.#titles.close(id);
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

      const announced = await this.#startLine({
        id,
        live,
        prompt,
        messageId,
        ingestSignal: signal,
        left: () => queue.view,
      });

      // Lines sent while this one prepared its skills wait behind it: the answer says so.
      return { status: 'started', node, messageId, ...queue.view, ...announced };
    }

    if (!('text' in prompt)) {
      throw new ConversationsError({
        reason: 'cannot_queue',
        message:
          'A prompt that picks skills cannot wait in the queue, and something runs or waits ahead of it: send it as text, or once nothing does',
      });
    }

    this.#storage.assertHealthy(id);

    // Its files are stored now, not when it starts.
    const added = await queueLineWithFiles({
      id,
      live,
      queue,
      files: this.#files,
      text: prompt.text,
      attachments: prompt.attachments,
      signal,
    });

    return { status: 'queued', node, messageId: added.messageId, ...added.queue };
  }

  /** See `Conversations.uploadAttachment`. */
  upload(params: Parameters<PromptFiles['upload']>[0]) {
    return this.#files.upload(params);
  }

  /** The lines waiting in conversation `id`, oldest first. */
  lines(id: ConversationId): string[] {
    return this.#queueOf(id).lines;
  }

  /** The lines waiting in conversation `id` with the attachments of each. */
  view(id: ConversationId): QueueView {
    return this.#queueOf(id).view;
  }

  /**
   * Resolves a client's edit of conversation `id`'s queue (see `Conversations.setQueue`) and
   * applies it. A new line that names a file ends the queue's claim on it as the file is looked
   * up, so an edit that removes the line which stored it, applied before this one, cannot delete it.
   */
  async edit(params: {
    id: ConversationId;
    live: LiveConversation;
    queued: readonly string[];
    queuedAttachments?: QueuedPrompts['queuedAttachments'];
  }): Promise<void> {
    const { id, live, queued, queuedAttachments } = params;
    const next = await resolveEditedQueue({
      live,
      queued,
      queuedAttachments,
      current: () => this.#lines.get(id)?.entries ?? [],
      onReferenced: (refs) => this.#lines.get(id)?.release(refs),
    });

    await this.#queueOf(id).replace(next);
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

    // What this prompt's own upload stored: a queued line's files are the queue's, not this send's.
    let fresh: AttachmentRef[] = [];
    // Whether `conversation.send` ran: its run then owns the files' fate (`onAbandoned`).
    let sent = false;

    // Nothing iterates `events` when a step throws, so the switch is released here.
    const sending = prepareForSend({
      prompt,
      skills,
      signal: stopSignal,
      assertHealthy: () => this.#storage.assertHealthy(id),
      // Before the conversation is touched, so a file that cannot be kept leaves no history entry.
      ingest: async () => {
        if (stored) return [...stored];

        const files = await this.#files.storeOrRefuse({
          id,
          live,
          inputs: prompt.attachments,
          signal: ingestSignal ? AbortSignal.any([stopSignal, ingestSignal]) : stopSignal,
          // A file named here may be held by this prompt's message before the queue can know.
          referenced: (refs) => this.#lines.get(id)?.release(refs),
        });

        fresh = freshRefsOf({ inputs: prompt.attachments, stored: files });

        return files;
      },
      settleWake: () => conversation.settleWake(),
      start: ({ prepared, attachments }) => {
        return startPromptRun({
          id,
          live,
          prompt,
          prepared,
          attachments,
          messageId,
          stop,
          stopSignal,
          titles: this.#titles,
          onStarted,
          // The message joins the history only when the events are read: a run stopped before
          // that is ended on its own, and then the files no message names are taken back.
          onAbandoned: () => this.#files.discard({ id, live, refs: fresh }),
          // From here the run owns the files' fate, even if the announcement throws.
          onSent: () => {
            sent = true;
          },
        });
      },
      onFailure: release,
    });
    // The run could not start (the conversation was closed or deleted meanwhile, a stop, a busy
    // conversation): the files this prompt stored have no message, so they go. A run that did
    // start but whose announcement failed is ended instead, and takes them back once it has.
    const { prepared, attachments, events } = await sending.catch(async (caughtError: unknown) => {
      if (!sent) await this.#files.discard({ id, live, refs: fresh });
      throw caughtError;
    });

    return {
      events: untilDone({ release, events }),
      text: prepared.text,
      ...(prepared.parts && { parts: prepared.parts }),
      ...(attachments.length > 0 && { attachments }),
    };
  }

  /**
   * Starts `prompt` as the next prompt, says so on the stream (`prompt_started`, with the lines
   * `left` behind it as it starts, read then), and reads its run: nobody else does. The user
   * message the prompt becomes has `messageId`, the id it was accepted with. Returns the notices
   * `prompt_started` carried: the attachments the model it started on will not see.
   */
  async #startLine(
    params: Omit<SendParams, 'onStarted' | 'signal' | 'messageId'> & {
      messageId: MessageId;
      left: () => QueueView;
    },
  ): Promise<ReturnType<typeof announcePromptStarted>> {
    const { id, live, prompt, messageId, left } = params;
    const text = promptTextOf(prompt);
    let announced: ReturnType<typeof announcePromptStarted> = {};
    const { events } = await this.#send({
      ...params,
      onStarted: (attachments) => {
        announced = announcePromptStarted({ live, messageId, text, attachments, left });
      },
    });

    void readToEnd({ events, onFailure: (error) => this.#onPromptFailure?.({ id, error }) });

    return announced;
  }
}
