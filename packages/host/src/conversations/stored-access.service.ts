import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { deleteStoredConversation } from './delete-stored.helper.js';
import { InFlight } from './in-flight.service.js';

/**
 * Who is working on a stored conversation, by id, so a reopen, a close and a delete of one
 * conversation never overlap: a reopen reading what a delete is removing, or a delete removing the
 * folder of a conversation that is going live, would leave a live conversation without storage.
 */
export class StoredAccess {
  readonly #reopening = new InFlight<ConversationId, ConversationId>();
  /** Each conversation being closed: no longer live, but its writes are not all done. */
  readonly #closing = new InFlight<ConversationId, void>();
  readonly #deleting = new InFlight<ConversationId, void>();

  /**
   * Reopens `id` with `read` once a close or a delete of it has ended, however it ended, and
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
        await Promise.all([this.#closing.settled(id), this.#deleting.settled(id)]);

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
        await this.#closing.settled(id);
        await deleteStoredConversation({
          store,
          id,
          isBusy: () => isLive() || this.#reopening.has(id),
        });
      },
    });
  }
}
