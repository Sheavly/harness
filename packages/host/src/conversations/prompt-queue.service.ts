import { StoreError } from '@sheavly/core/errors/store.errors';
import { MAX_QUEUED_ATTACHMENTS } from '@sheavly/protocol/attachment/attachment.constants';
import type {
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { QueueUpdate } from '@sheavly/protocol/queue/queue.types';
import {
  MAX_QUEUED_CHARS,
  MAX_QUEUED_LINE_CHARS,
  MAX_QUEUED_LINES,
} from '@sheavly/protocol/server/server.constants';
import { queuedPromptsSchema } from '@sheavly/protocol/server/server.validator';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import type { Conversation } from '../conversation/conversation.types.js';
import { mintMessageId } from '../conversation/message-id.helper.js';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { QueuedEntry, QueuedLine, QueueView } from './conversations.types.js';
import { QueueOwnership } from './queue-ownership.service.js';
import { replaceLines, viewOf, withoutLine } from './queued-lines.utils.js';

/** The refusal of a line the queue cannot hold: too long, too many files, or a full queue. */
function cannotWait(): ConversationsError {
  return new ConversationsError({
    reason: 'cannot_queue',
    message:
      'This line cannot wait in the queue: it is too long for it, it has more attachments than the queue may hold, or the queue is full',
  });
}

/** What the runner is given to start: the line, and a call that takes it out of the queue. */
type LineStart = {
  text: string;
  attachments: readonly StoredAttachment[];
  messageId: MessageId;
  /** Takes the line out of the queue as it starts and returns the lines left behind it. */
  taken: () => QueueView;
};

/**
 * The lines waiting in one live conversation, oldest first, and the one runner that starts each
 * as the next prompt once nothing runs: a run going now is asked to end at its completion point
 * and waited for, and a run held on `await_tasks` ignores that until its grouped work has settled
 * and the model has finished (flow rules 3 and 4). Every change goes on the stream (`publish`) and
 * to the store (`keep`), so the lines survive a restart.
 *
 * Lines a reopen restored are parked: they wait, but none starts until the user sends the next
 * line, since reopening never runs them; so are lines a client puts while none waits on a run. A
 * line leaves the queue only once it has started, so a close or a crash before that keeps it. A
 * stop leaves the lines, which start after the stopped run; a stop that reaches a line still
 * preparing its skills keeps it, parked. A closed conversation starts none. A line that cannot
 * start is reported (`prompt_refused`) and dropped, so the ones behind it still run.
 *
 * Each line has the message id it was accepted with, which its run's user message has when it
 * starts, and which every update about it carries (`prompt_started`, `prompt_refused`, and
 * `dropped` on `queue_changed` for a line a client's edit left out). The ids are in memory only:
 * lines a reopen restores get new ones.
 *
 * A line may carry attachments: files stored when it was queued, so the queue, its stored form, its
 * updates and the stream hold references and never bytes. When the line starts its references go
 * to the run as they are, with no second ingest.
 *
 * The queue owns the files its lines freshly stored (`QueueOwnership`): when a line leaves without
 * starting (removed, edited away, refused) the files no remaining line names, and no message holds,
 * are deleted (`discard`), so a client cannot fill the conversation's quota with files nobody
 * will read. A file a line only named is never deleted for it, and a restart's restored lines own
 * nothing. A file another prompt or line has looked up by reference is released (`release`) and
 * never deleted by the queue afterwards: leaking is chosen over deleting a file a message may hold.
 */
export class PromptQueue {
  #lines: QueuedLine[];
  #parked: boolean;
  #draining = false;
  /** The line the runner is starting: it stays in the queue until it has started. */
  #starting: MessageId | undefined;
  /** The files of the line being started: they are headed for a message, whatever the queue says. */
  #startingFiles: readonly StoredAttachment[] = [];
  readonly #ownership = new QueueOwnership();
  readonly #discard: (refs: readonly AttachmentRef[]) => Promise<void>;
  readonly #conversation: Pick<Conversation, 'state' | 'yieldPrompt' | 'whenIdle' | 'deferWakes'>;
  readonly #preparing: () => Promise<void> | undefined;
  readonly #start: (params: LineStart) => Promise<void>;
  /** The writes of the lines not yet done, which a reopen waits for. */
  readonly #writes = new Set<Promise<void>>();
  readonly #publish: (update: QueueUpdate) => void;
  readonly #keep: (lines: readonly QueuedEntry[]) => Promise<void>;
  readonly #onStoreFailure: (failure: StoreError) => void;
  readonly #onStartFailure: (error: unknown) => void;
  readonly #closed: () => boolean;

  constructor(params: {
    /** What a reopen restored, parked; none for a new conversation. */
    restored: readonly QueuedEntry[];
    conversation: Pick<Conversation, 'state' | 'yieldPrompt' | 'whenIdle' | 'deferWakes'>;
    /** Settles when a prompt sent outside the queue has started or failed; none when none prepares. */
    preparing: () => Promise<void> | undefined;
    /**
     * Starts `text` as the next prompt, with `messageId` as its user message's id and its
     * `attachments` (already stored) as the message's; rejects when it can't. It calls `taken` as
     * the prompt starts, which takes the line out of the queue and returns the lines left behind it.
     */
    start: (params: LineStart) => Promise<void>;
    publish: (update: QueueUpdate) => void;
    keep: (lines: readonly QueuedEntry[]) => Promise<void>;
    /**
     * Deletes files the queue stored for lines that are gone, unless a message holds them. It
     * never rejects: a file it cannot delete is the app's to hear about.
     */
    discard: (refs: readonly AttachmentRef[]) => Promise<void>;
    onStoreFailure: (failure: StoreError) => void;
    /** Hears why a line could not start when it is not a refusal the user can act on. */
    onStartFailure: (error: unknown) => void;
    /** Whether the conversation is gone: nothing starts after that. */
    closed: () => boolean;
  }) {
    this.#lines = params.restored.map((entry) => ({ ...entry, messageId: mintMessageId() }));
    this.#parked = this.#lines.length > 0;
    this.#conversation = params.conversation;
    this.#preparing = params.preparing;
    this.#start = params.start;
    this.#publish = params.publish;
    this.#keep = params.keep;
    this.#discard = params.discard;
    this.#onStoreFailure = params.onStoreFailure;
    this.#onStartFailure = params.onStartFailure;
    this.#closed = params.closed;
  }

  /** The lines waiting now, oldest first. */
  get lines(): string[] {
    return this.#lines.map(({ text }) => text);
  }

  /** The lines waiting now, with the files of each. */
  get entries(): readonly QueuedEntry[] {
    return this.#lines;
  }

  /** The lines waiting now with their attachments, as the stream and the store show them. */
  get view(): QueueView {
    return viewOf(this.#lines);
  }

  /**
   * Throws `cannot_queue` when a line of `text` with `attachments` more files could not join: a
   * full queue, or the files the queue may hold. Asked before the files are stored, so a line that
   * cannot wait leaves nothing in the store; `add` checks again, since the queue may change
   * meanwhile.
   */
  refuseIfFull(params: { text: string; attachments: number }): void {
    const held = this.#lines.reduce((total, line) => total + line.attachments.length, 0);
    const chars = this.#lines.reduce((total, line) => total + line.text.length, 0);
    const full =
      this.#lines.length >= MAX_QUEUED_LINES ||
      params.text.length > MAX_QUEUED_LINE_CHARS ||
      chars + params.text.length > MAX_QUEUED_CHARS ||
      held + params.attachments > MAX_QUEUED_ATTACHMENTS;

    if (full) throw cannotWait();
  }

  #refuseUnlessFits(lines: readonly QueuedEntry[]): void {
    if (!queuedPromptsSchema.safeParse(viewOf(lines)).success) throw cannotWait();
  }

  /** Resolves once the writes of the lines begun so far are done: a reopen reads the file after. */
  async settled(): Promise<void> {
    await Promise.all(this.#writes);
  }

  /**
   * Lines wait, or the runner is starting one: a prompt sent now must queue behind them, never
   * start ahead.
   */
  get busy(): boolean {
    return this.#draining || this.#lines.length > 0;
  }

  /**
   * Holds wakes back while lines may start or a prompt is being prepared: either delivers what
   * finished. Called as either changes.
   */
  syncWakes(): void {
    this.#conversation.deferWakes(this.#waiting || this.#preparing() !== undefined);
  }

  /**
   * Puts `line` behind the waiting ones, gives it its message id, releases parked ones, and starts
   * the runner. Returns the lines after it and the line's id. `attachments` are files already
   * stored for it, and `fresh` the ones of them its own upload stored, which the queue then owns.
   * Throws `not_found`, changing nothing, when the conversation was closed while the files were
   * stored, and `cannot_queue`, changing nothing, for a line longer than a queued line may be,
   * one with more files than the queue may hold, or a full queue (the queue may have filled while
   * the files were stored). Neither deletes the files: the caller does (`discardUnqueued`).
   */
  async add(
    line: QueuedEntry,
    fresh: readonly AttachmentRef[] = [],
  ): Promise<{ queue: QueueView; messageId: MessageId }> {
    if (this.#closed()) {
      throw new ConversationsError({
        reason: 'not_found',
        message: 'This conversation was closed: its queue takes no more lines',
      });
    }

    const added = { ...line, messageId: mintMessageId() };
    const lines = [...this.#lines, added];

    this.#refuseUnlessFits(lines);

    this.#ownership.own(fresh);
    this.#parked = false;
    await this.#change({ lines, dropped: [] });
    this.#run();

    return { queue: this.view, messageId: added.messageId };
  }

  /**
   * Replaces the waiting lines whole, as a client edited them. A line that is still there keeps
   * its id, a new one gets one, and the ids of the lines left out go out as `dropped`. Lines
   * waiting behind a run keep waiting for it; put while none waits, they are parked: an edit never
   * starts a prompt itself, only the next line sent does.
   */
  async replace(next: readonly QueuedEntry[]): Promise<void> {
    if (!this.#draining) this.#parked = next.length > 0;

    const { lines, dropped } = replaceLines({
      current: this.#lines,
      next,
      mint: mintMessageId,
    });

    // The line being started goes on starting whatever the edit says, so it is not dropped.
    await this.#change({ lines, dropped: dropped.filter((id) => id !== this.#starting) });
    await this.#discardOrphans();
    this.#run();
  }

  /**
   * Stops owning `refs`, files a prompt or another line has just looked up by reference: it may
   * hold them in a message, so removing the line that stored them must not delete them (see
   * `QueueOwnership.release`). Synchronous, so a caller can do it in the step that found them.
   *
   * @throws AttachmentError `not_found` for a file this queue is deleting right now.
   */
  release(refs: readonly AttachmentRef[]): void {
    this.#ownership.release(refs);
  }

  /**
   * Deletes the `fresh` files a failed `add` left unqueued: those no waiting line (nor the line
   * being started) names, so a line that did get in keeps its files whatever failed after it.
   */
  async discardUnqueued(fresh: readonly AttachmentRef[]): Promise<void> {
    const named = new Set(this.#filesInQueue().map(({ attachment }) => attachment));

    await this.#discard(fresh.filter((ref) => !named.has(ref)));
  }

  /** The files the waiting lines and the line being started name. */
  #filesInQueue(): StoredAttachment[] {
    return [...this.#lines.flatMap((line) => [...line.attachments]), ...this.#startingFiles];
  }

  /** Deletes the owned files no line names any more, unless a message holds them. */
  async #discardOrphans(): Promise<void> {
    const orphans = this.#ownership.takeOrphans(this.#filesInQueue());

    try {
      await this.#discard(orphans);
    } finally {
      this.#ownership.deleted(orphans);
    }
  }

  /** Lines wait that may start: some, and not parked. */
  get #waiting(): boolean {
    return this.#lines.length > 0 && !this.#parked;
  }

  async #change(params: { lines: QueuedLine[]; dropped: readonly MessageId[] }): Promise<void> {
    const { lines, dropped } = params;
    const same =
      lines.length === this.#lines.length &&
      lines.every(({ messageId }, i) => messageId === this.#lines[i]?.messageId);

    this.#lines = lines;
    this.syncWakes();
    // A client that puts the same lines again changes nothing on the stream or on disk.
    if (same && dropped.length === 0) return;
    this.#publish({
      type: 'queue_changed',
      ...this.view,
      ...(dropped.length > 0 && { dropped: [...dropped] }),
    });
    await this.#store();
  }

  /** Writes the lines; a failed write is announced, and the lines in memory still run. */
  async #store(): Promise<void> {
    const write = this.#write();

    this.#writes.add(write);

    try {
      await write;
    } finally {
      this.#writes.delete(write);
    }
  }

  async #write(): Promise<void> {
    try {
      await this.#keep(this.#lines);
    } catch (caughtError) {
      // Only a store failure is expected: the conversation says so on its stream and goes on.
      if (!(caughtError instanceof StoreError)) throw caughtError;
      this.#onStoreFailure(caughtError);
    }
  }

  /** Starts the runner unless it runs, nothing may start, or the conversation is gone. */
  #run(): void {
    if (this.#draining || !this.#waiting || this.#closed()) return;
    this.#draining = true;
    // Nothing awaits the runner: a throw out of it would be an unhandled rejection that stops the
    // host. A line added just as it finished would otherwise wait for the next one.
    void this.#drain()
      .catch((caughtError: unknown) => this.#onStartFailure(caughtError))
      .finally(() => {
        this.#draining = false;
        this.#run();
      });
  }

  async #drain(): Promise<void> {
    while (this.#waiting && !this.#closed()) {
      await this.#untilFree();

      // Read after waiting: a client may have replaced the lines meanwhile.
      const [line] = this.#lines;

      if (line === undefined || !this.#waiting || this.#closed()) return;

      // The line stays in the queue until it has started, so a close or a stop before that keeps it.
      const outcome = await this.#startOrRefuse(line);

      // A refused line is gone for good, and so is a kept one that an edit removed while it
      // started: their files go with them unless a line or a message still holds them.
      if (outcome !== 'started') await this.#discardOrphans();

      if (outcome === 'kept') {
        this.#parked = !this.#closed();
        this.syncWakes();

        return;
      }

      // A closed queue writes nothing more: a reopen may already own the file.
      if (!this.#closed()) await this.#store();
      // Wakes stayed deferred until the line started, so none could take its place meanwhile.
      this.syncWakes();
    }
  }

  /**
   * Starts `line` with its own message id, or reports why it can't; `kept` when a close, or a stop
   * reaching the line while its skills were prepared, came before it started: it stays in the queue.
   */
  async #startOrRefuse(line: QueuedLine): Promise<'started' | 'refused' | 'kept'> {
    const { text, messageId, attachments } = line;
    let taken = false;
    const take = () => {
      taken = true;
      this.#take(messageId);

      return this.view;
    };

    this.#starting = messageId;
    this.#startingFiles = attachments;

    try {
      await this.#start({ text, attachments, messageId, taken: take });
      // The run's user message holds them now: the queue answers for them no more.
      this.#ownership.handOver(attachments);

      return 'started';
    } catch (caughtError) {
      const stopped = caughtError instanceof Error && caughtError.name === 'AbortError';

      if (!taken && (this.#closed() || stopped)) {
        this.#reportVanished(messageId);

        return 'kept';
      }

      if (!taken) this.#take(messageId);
      this.#refuse({ line, caughtError });

      return 'refused';
    } finally {
      this.#starting = undefined;
      this.#startingFiles = [];
    }
  }

  /** Takes the line with `messageId` out of the waiting lines. */
  #take(messageId: MessageId): void {
    this.#lines = withoutLine({ lines: this.#lines, messageId });
  }

  /**
   * Says a line a client's edit left out while it was starting, and that then did not start, is
   * gone: it is neither waiting nor running, which no other update would tell.
   */
  #reportVanished(messageId: MessageId): void {
    if (this.#closed() || this.#lines.some((line) => line.messageId === messageId)) return;
    this.#publish({ type: 'queue_changed', ...this.view, dropped: [messageId] });
  }

  /**
   * Tells every follower why `line` could not start. A refusal of our own making (its skill is
   * gone, a run goes) says so; anything else, or a storage failure naming its file, can hold paths
   * or a provider's reply, so followers get a fixed text and the app the error.
   */
  #refuse(params: { line: QueuedLine; caughtError: unknown }): void {
    const { line, caughtError } = params;
    const own =
      caughtError instanceof SessionError ||
      (caughtError instanceof ConversationsError && caughtError.reason !== 'storage_failed');

    if (!own) this.#onStartFailure(caughtError);
    this.#publish({
      type: 'prompt_refused',
      messageId: line.messageId,
      text: line.text,
      ...(line.attachments.length > 0 && { attachments: [...line.attachments] }),
      error: own ? caughtError.message : 'This line could not start; the server log says why',
      ...this.view,
    });
  }

  /** Waits until no run goes and no prompt is being prepared, asking a run to end when it can. */
  async #untilFree(): Promise<void> {
    while (!this.#closed()) {
      if (this.#conversation.state !== 'idle') {
        this.#conversation.yieldPrompt();
        await this.#conversation.whenIdle();
        continue;
      }

      const preparing = this.#preparing();

      if (!preparing) return;
      await preparing;
    }
  }
}
