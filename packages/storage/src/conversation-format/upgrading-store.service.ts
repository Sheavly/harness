import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { LogSink } from '@sheavly/logger/logger/logger.types';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { now } from '@sheavly/core/clock/clock.helper';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type {
  ConversationStore,
  ChannelLog,
  ChannelMigrations,
  DocumentStore,
  HistoryLog,
  LegacyStream,
  MadeCurrent,
  NewChannel,
} from '@sheavly/core/store/store.types';
import { madeCurrentAsItWas } from '@sheavly/core/store/store.utils';
import type { FormatRunner } from './format-runner.service.js';
import type { FormatEvent, FormatUpgrade } from './format-upgrade.types.js';
import { RefusalMemory } from './refusal-memory.service.js';
import {
  readAfter,
  upgradingAttachments,
  upgradingChannel,
  upgradingDocument,
  upgradingHistory,
  upgradingLegacyStream,
  upgradingMigrations,
  upgradingOutputs,
} from './upgrading-handles.helper.js';

/** One caller waiting for an upgrade: told what the run did, or why it was refused. */
type Waiter = { resolve: (upgrade: MadeCurrent) => void; reject: (caughtError: unknown) => void };

/** A conversation store that also says where a conversation's own log goes (`FileConversationStore`). */
type LoggingStore = ConversationStore & { logSink(id: ConversationId): LogSink };

/**
 * The conversation store application code uses: the raw store behind it, with every conversation
 * made current (`FormatRunner.makeCurrent`) before any call that reads or writes it. A newer
 * form than this code reads, or an upgrade that fails, rejects the call with a
 * `ConversationFormatError` and leaves the conversation as it was. It satisfies the same store
 * contract as the raw store, and `logSink` passes through.
 *
 * `legacyStream`, `history`, `channel`, `shell`, `queue`, `outputs` and `attachments` give a handle
 * at once, as the store does; every call on a handle waits for the conversation to be current.
 * `list` and `get` read the index only and pass through untouched: they are how a conversation is
 * found, and a listing must not upgrade every conversation it names. `delete` waits for an upgrade
 * under way and then deletes, whether or not that upgrade succeeded, so a conversation that cannot
 * be opened can still be removed.
 *
 * One upgrade runs per conversation at a time: callers that arrive while it runs share it. A
 * conversation found current stays so for this process, which alone serves the home; the version
 * file is read again only by a process that starts.
 */
export class UpgradingConversationStore implements ConversationStore {
  readonly #store: LoggingStore;
  readonly #runner: FormatRunner;
  readonly #onFormat: ((event: FormatEvent) => void) | undefined;
  /** Conversations found current, so only the first call on one pays for the check. */
  readonly #current = new Set<ConversationId>();
  /** The upgrade under way of each conversation; it never rejects, `delete` waits for it. */
  readonly #upgrades = new Map<ConversationId, Promise<void>>();
  /** The callers waiting for the upgrade under way, in the order they asked. */
  readonly #waiting = new Map<ConversationId, Waiter[]>();
  readonly #refusals = new RefusalMemory();

  /**
   * `store` is the raw store, which `runner` upgrades through (never this object). `onFormat` is
   * told, with counts and a closed reason, of each upgrade that ran and each conversation refused
   * for its form; it must not throw.
   */
  constructor(params: {
    store: LoggingStore;
    runner: FormatRunner;
    onFormat?: (event: FormatEvent) => void;
  }) {
    this.#store = params.store;
    this.#runner = params.runner;
    this.#onFormat = params.onFormat;
  }

  legacyStream(id: ConversationId): LegacyStream {
    return upgradingLegacyStream({
      stream: this.#store.legacyStream(id),
      ensure: this.#ensure(id),
    });
  }

  history(params: { id: ConversationId; session?: SessionId | undefined }): HistoryLog {
    return upgradingHistory({ log: this.#store.history(params), ensure: this.#ensure(params.id) });
  }

  userMessagesForMigration(id: ConversationId): AsyncIterable<HistoryRecord> {
    return readAfter({
      ensure: this.#ensure(id),
      read: () => this.#store.userMessagesForMigration(id),
    });
  }

  streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncIterable<LegacyStreamEntry> {
    return readAfter({
      ensure: this.#ensure(params.id),
      read: () => this.#store.streamForMigration(params),
    });
  }

  channel(params: { id: ConversationId; channel: string }): ChannelLog {
    return upgradingChannel({ log: this.#store.channel(params), ensure: this.#ensure(params.id) });
  }

  async channels(id: ConversationId): Promise<string[]> {
    await this.ensureCurrent(id);

    return this.#store.channels(id);
  }

  migrateChannels(id: ConversationId): ChannelMigrations {
    return upgradingMigrations({
      migrations: this.#store.migrateChannels(id),
      ensure: this.#ensure(id),
    });
  }

  async createChannels(params: {
    id: ConversationId;
    channels: readonly NewChannel[];
  }): Promise<{ created: boolean }> {
    await this.ensureCurrent(params.id);

    return this.#store.createChannels(params);
  }

  async addChannel(params: {
    id: ConversationId;
    channel: NewChannel;
  }): Promise<{ created: boolean }> {
    await this.ensureCurrent(params.id);

    return this.#store.addChannel(params);
  }

  shell(id: ConversationId): DocumentStore {
    return upgradingDocument({ document: this.#store.shell(id), ensure: this.#ensure(id) });
  }

  outputs(id: ConversationId): OutputStore {
    return upgradingOutputs({ outputs: this.#store.outputs(id), ensure: this.#ensure(id) });
  }

  attachments(id: ConversationId): AttachmentStore {
    return upgradingAttachments({
      attachments: this.#store.attachments(id),
      ensure: this.#ensure(id),
    });
  }

  queue(id: ConversationId): DocumentStore {
    return upgradingDocument({ document: this.#store.queue(id), ensure: this.#ensure(id) });
  }

  /** Where conversation `id`'s log entries go: a log is not part of the conversation's form. */
  logSink(id: ConversationId): LogSink {
    return this.#store.logSink(id);
  }

  async list(): Promise<StoredConversation[]> {
    return this.#store.list();
  }

  async get(id: ConversationId): Promise<StoredConversation | undefined> {
    return this.#store.get(id);
  }

  async writeIndex(conversation: StoredConversation): Promise<void> {
    await this.ensureCurrent(conversation.id);
    await this.#store.writeIndex(conversation);
  }

  async rename(params: { id: ConversationId; title: string }): Promise<void> {
    await this.ensureCurrent(params.id);
    await this.#store.rename(params);
  }

  async delete(id: ConversationId): Promise<void> {
    // Settled, not awaited for its result: a conversation whose upgrade failed is still deleted.
    await Promise.allSettled([this.#upgrades.get(id)]);

    try {
      await this.#store.delete(id);
    } finally {
      // Forgotten only once the folder is gone: a call that arrives while it is being removed
      // still finds the conversation current and does not start an upgrade over it.
      this.#current.delete(id);
      this.#refusals.forget(id);
      this.#runner.forget(id);
    }
  }

  /**
   * Resolves when conversation `id` is current, starting its upgrade when none is under way.
   * Rejects with a `ConversationFormatError` (see `FormatRunner.makeCurrent`); a refusal is not
   * remembered here, so the next call looks again: a failed step is answered from the runner's
   * memory only while the files it read are unchanged.
   *
   * Not `async`, and it returns the waiter's own promise: a caller's wait must end in the order
   * the calls were made (see `#wait`), and an `async` wrapper would add hops a later caller on a
   * current conversation does not pay.
   */
  ensureCurrent(id: ConversationId): Promise<void> {
    return this.#current.has(id) ? Promise.resolve() : this.#wait(id);
  }

  /**
   * Makes conversation `id` current and says what the upgrade did: the version it had and has, the
   * steps that ran, a step it stopped at with nothing to do yet (`current: false`), an optional
   * step that failed (`skipped`). A conversation already current answers `steps: 0`. Rejects as
   * `ensureCurrent` does, and joins an upgrade already under way, so the answer is that run's: it
   * is handed to the callers that waited for it and kept nowhere.
   */
  makeCurrent(id: ConversationId): Promise<MadeCurrent> {
    if (this.#current.has(id)) return Promise.resolve(madeCurrentAsItWas());

    const waiter = Promise.withResolvers<MadeCurrent>();

    this.#join({ id, waiter });

    return waiter.promise;
  }

  /**
   * What a handle waits for before each call: nothing once the conversation is current, so a call
   * on a current conversation costs no more than it did on the raw store.
   */
  #ensure(id: ConversationId): () => Promise<void> | undefined {
    return () => (this.#current.has(id) ? undefined : this.#wait(id));
  }

  /**
   * One promise per caller of a conversation that is not current yet, all settled in the call order
   * by `#becomeCurrent` or `#refuse`. The invariant that keeps the calls of one conversation in
   * order: the id joins `#current` in the same synchronous step that settles every waiter, so each
   * waiter's continuation is queued before any later call can see the conversation as current and
   * queue its own. A call that began earlier therefore always resumes before one that began later.
   */
  #wait(id: ConversationId): Promise<void> {
    const waiter = Promise.withResolvers<undefined>();

    this.#join({
      id,
      waiter: { resolve: () => waiter.resolve(undefined), reject: waiter.reject },
    });

    return waiter.promise;
  }

  /** Puts `waiter` at the end of the queue of `id`'s upgrade, starting that upgrade when none is under way. */
  #join(params: { id: ConversationId; waiter: Waiter }): void {
    const { id, waiter } = params;
    const queue = this.#waiting.get(id);

    if (queue) {
      queue.push(waiter);
    } else {
      this.#waiting.set(id, [waiter]);
      this.#startUpgrade(id);
    }
  }

  #startUpgrade(id: ConversationId): void {
    const upgrade = this.#upgrade(id).then(
      (upgrade) => this.#settle({ id, upgrade }),
      (caughtError: unknown) => this.#refuse({ id, caughtError }),
    );

    this.#upgrades.set(id, upgrade);
  }

  /**
   * Lets the waiters go on. A conversation a step had nothing to do for yet (`current` false) is
   * not remembered as current, so its next call asks again; its waiters proceed as they would on
   * the raw store, the conversation being as it was stored.
   */
  #settle(params: { id: ConversationId; upgrade: FormatUpgrade }): void {
    const { id, upgrade } = params;

    this.#upgrades.delete(id);

    if (upgrade.current) {
      this.#current.add(id);
      this.#refusals.forget(id);
    }

    for (const waiter of this.#waiting.get(id) ?? []) waiter.resolve(upgrade);

    this.#waiting.delete(id);
  }

  #refuse(params: { id: ConversationId; caughtError: unknown }): void {
    const { id, caughtError } = params;

    this.#upgrades.delete(id);

    const waiters = this.#waiting.get(id) ?? [];

    this.#waiting.delete(id);

    for (const waiter of waiters) waiter.reject(caughtError);
  }

  /**
   * One upgrade, told to `onFormat` as what it came to: steps that ran, or a refusal. A refusal is
   * told once for each reason until the conversation becomes current or is deleted: a refused
   * conversation is asked for at every call, and a UI that polls one must not flood the log.
   */
  async #upgrade(id: ConversationId): Promise<FormatUpgrade> {
    const started = now();

    try {
      const upgrade = await this.#runner.makeCurrent(id);
      const { from, to, steps, skipped } = upgrade;

      if (steps > 0) {
        this.#onFormat?.({ kind: 'upgraded', id, from, to, steps, durationMs: now() - started });
      }

      // Told once per conversation, as a refusal is: the next access finds the failure remembered.
      if (skipped !== undefined && this.#refusals.isFirst({ id, reason: `skipped:${skipped}` })) {
        this.#onFormat?.({ kind: 'step_skipped', id, step: skipped, from: to });
      }

      return upgrade;
    } catch (caughtError) {
      if (
        caughtError instanceof ConversationFormatError &&
        this.#refusals.isFirst({ id, reason: caughtError.format })
      ) {
        this.#onFormat?.({ kind: 'refused', id, reason: caughtError.format });
      }

      throw caughtError;
    }
  }
}
