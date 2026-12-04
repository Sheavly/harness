import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrationStatus } from '@sheavly/protocol/store/store.types';
import type { PreChannelMigration, RunningMigration } from './conversations.types.js';
import { deleteStoredConversation } from './delete-stored.helper.js';
import { refuseMigrationWhenBusy } from './migrate-stored.helper.js';
import { InFlight } from './in-flight.service.js';
import { refuseRenameWhenBusy, renameStoredConversation } from './rename-stored.helper.js';

/**
 * Who is working on a stored conversation, by id, so a reopen, a close, a delete and a rename of
 * one conversation never overlap: a reopen reading what a delete is removing, or a delete removing the
 * folder of a conversation that is going live, would leave a live conversation without storage.
 *
 * Ordering rule: an operation waits only on operations registered BEFORE it, and takes them
 * synchronously in its own call (`settled` and `#renamed` read their map when called, not when
 * awaited). A later operation waits on this one instead, so no wait can ever form a cycle.
 */
export class StoredAccess {
  readonly #reopening = new InFlight<ConversationId, ConversationId>();
  /** Each conversation being closed: no longer live, but its writes are not all done. */
  readonly #closing = new InFlight<ConversationId, void>();
  readonly #deleting = new InFlight<ConversationId, void>();
  /** Each conversation whose channels are being migrated alone, with how far each is. */
  readonly #migrating = new InFlight<ConversationId, PreChannelMigration>();
  readonly #progress = new Map<ConversationId, RunningMigration>();
  /** The last rename queued for each conversation: a later one runs after it, so the last wins. */
  readonly #renaming = new Map<ConversationId, Promise<void>>();

  /**
   * Reopens `id` with `read` once a close, a delete or a rename of it has ended, however it ended, and
   * answers `id` without reading when `isLive` then. Two reopens at once share one: both would log
   * the repair placeholder. It is registered before anything awaits, so a delete sees it.
   */
  async reopen(params: {
    id: ConversationId;
    isLive: () => boolean;
    read: () => Promise<ConversationId>;
  }): Promise<ConversationId> {
    const { id, isLive, read } = params;

    return this.#reopening.run({
      key: id,
      start: async () => {
        // A conversation being closed is no longer live, but its stream, history and channels are
        // still being written: reading them now would find the old process in the middle of its
        // ending and call a node that is about to close lost. The caller of `close` is the one to
        // hear of a failure. A delete under way goes first, so the reopen finds it gone.
        // A rename under way goes first too, so the reopened conversation shows its title.
        // A migration under way goes first too, so the reopen finds the channels and does not
        // build them a second time.
        await Promise.all([
          this.#closing.settled(id),
          this.#deleting.settled(id),
          this.#renamed(id),
          this.#migrating.settled(id),
        ]);

        return isLive() ? id : read();
      },
    });
  }

  /** Runs `close` as the closing of `id`: a reopen or a delete of it waits until it has ended. */
  async close(params: { id: ConversationId; close: () => Promise<void> }): Promise<void> {
    await this.#closing.run({ key: params.id, start: params.close });
  }

  /**
   * Deletes stored conversation `id` from `store` once a close of it has ended; a second delete
   * of it at once shares the first. Throws as `deleteStoredConversation` does, with a reopen
   * under way as busy as a live conversation.
   */
  async delete(params: {
    store: ConversationStore;
    id: ConversationId;
    isLive: () => boolean;
  }): Promise<void> {
    const { store, id, isLive } = params;

    await this.#deleting.run({
      key: id,
      start: async () => {
        await Promise.all([
          this.#closing.settled(id),
          this.#renamed(id),
          this.#migrating.settled(id),
        ]);
        await deleteStoredConversation({
          store,
          id,
          isBusy: () => isLive() || this.#reopening.has(id),
        });
      },
    });
  }

  /**
   * Renames stored conversation `id` in `store` to `title`, already validated. Refused with
   * `conversation_live` when it is live, being reopened or being closed, at once. Two renames of
   * one id run one after the other, so the last one asked wins and both succeed. A reopen that
   * arrives while one runs waits for it; a delete that began first goes first, and the rename then
   * finds nothing (`not_found`), while one that arrives during the rename waits for it.
   */
  async rename(params: {
    store: ConversationStore;
    id: ConversationId;
    title: string;
    isLive: () => boolean;
  }): Promise<void> {
    const { store, id, title, isLive } = params;

    refuseRenameWhenBusy({
      id,
      isBusy: () => isLive() || this.#reopening.has(id) || this.#closing.has(id),
    });

    // Both predecessors are taken here, in this call, never in a later microtask: a delete that
    // registers after this call waits for this rename, and must not be waited on by it. Queued
    // before anything awaits, so a reopen or a delete that follows sees it. A reopen that arrives
    // later waits for the last queued rename, so none is refused for a reopen it preceded; the
    // live and reopen tests above cannot change in between.
    const before = Promise.all([
      this.#renamed(id),
      this.#deleting.settled(id),
      this.#migrating.settled(id),
    ]);
    const turn = before.then(async () => renameStoredConversation({ store, id, title }));

    this.#renaming.set(id, turn);

    try {
      await turn;
    } finally {
      if (this.#renaming.get(id) === turn) this.#renaming.delete(id);
    }
  }

  /**
   * Runs `migrate` as the migration of stored conversation `id`'s channels, once a close, a delete
   * or a rename of it has ended, however it ended. Refused with `conversation_live` when it is live
   * or being reopened, at once; a call while a migration of it runs joins it and gets its answer,
   * and a reopen, a delete or a rename that comes after waits for it. `migrate` gets the progress
   * to write while it runs, which is removed when it ends.
   */
  async migrate(params: {
    id: ConversationId;
    isLive: () => boolean;
    migrate: (progress: RunningMigration) => Promise<PreChannelMigration>;
  }): Promise<PreChannelMigration> {
    const { id, isLive } = params;

    if (!this.#migrating.has(id)) {
      refuseMigrationWhenBusy({ id, isBusy: () => isLive() || this.#reopening.has(id) });
    }

    return this.#migrating.run({
      key: id,
      start: async () => {
        // Taken in this call, as in `rename`: only what began before this migration is waited on.
        // Both tests above ran in this same turn, so no reopen began between them and the wait.
        await Promise.all([
          this.#closing.settled(id),
          this.#deleting.settled(id),
          this.#renamed(id),
        ]);

        const progress: RunningMigration = { phase: 'planning', done: 0, total: undefined };

        this.#progress.set(id, progress);

        try {
          return await params.migrate(progress);
        } finally {
          this.#progress.delete(id);
        }
      },
    });
  }

  /** How far the migration of `id` is, a copy: `idle` when none runs. */
  migrationStatus(id: ConversationId): MigrationStatus {
    const progress = this.#progress.get(id);

    if (!progress) return { state: 'idle' };

    const { phase, done, total } = progress;

    return { state: 'running', phase, done, ...(total !== undefined && { total }) };
  }

  /** Resolves when the last queued rename of `id` has ended, however it ended. */
  async #renamed(id: ConversationId): Promise<void> {
    await Promise.allSettled([this.#renaming.get(id)]);
  }
}
