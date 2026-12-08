import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type {
  MigrateStoredResponse,
  MigrationStatus,
  StoredConversation,
} from '@sheavly/protocol/store/store.types';
import type { StoredChannelsProblem, StoredListFilters } from './conversations.types.js';
import type { FormatWatch } from './format-watch.service.js';
import { listStoredConversations } from './stored-conversation.helper.js';
import { requireStore } from './lifecycle.helper.js';
import { migrateStoredConversation, migrationStatusOf } from './migrate-stored.helper.js';
import { validTitleOf } from './rename.helper.js';
import type { StoredAccess } from './stored-access.service.js';

/**
 * What a host does to a stored conversation that is not live and does not bring it back: delete,
 * rename and migrate its channels, each through `StoredAccess` so none overlaps a reopen, a close or
 * another of them on one id. `not_found` for every one when the host keeps no store.
 */
export class StoredOperations {
  readonly #access: StoredAccess;
  readonly #store: ConversationStore | undefined;
  readonly #isLive: (id: ConversationId) => boolean;
  readonly #onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  readonly #watch: FormatWatch | undefined;

  constructor(params: {
    access: StoredAccess;
    store: ConversationStore | undefined;
    isLive: (id: ConversationId) => boolean;
    onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
    /** What the app tells of the upgrades its store runs, so a migration can follow one. */
    watch?: FormatWatch | undefined;
  }) {
    this.#access = params.access;
    this.#store = params.store;
    this.#isLive = params.isLive;
    this.#onProblem = params.onProblem;
    this.#watch = params.watch;
  }

  /** The stored conversations, oldest first, `interrupted` for one marked open that is not live here. */
  async list(filters: StoredListFilters): Promise<StoredConversation[]> {
    return listStoredConversations({
      store: this.#store,
      isLive: (id) => this.#isLive(id),
      ...filters,
    });
  }

  async delete(id: ConversationId): Promise<void> {
    const store = requireStore({ store: this.#store, id });

    await this.#access.delete({ store, id, isLive: () => this.#isLive(id) });
  }

  /** Throws `bad_request` for a title `rename` refuses, before any lookup. */
  async rename(params: { id: ConversationId; title: string }): Promise<void> {
    const { id } = params;
    const title = validTitleOf(params.title);
    const store = requireStore({ store: this.#store, id });

    await this.#access.rename({ store, id, title, isLive: () => this.#isLive(id) });
  }

  async migrate(id: ConversationId): Promise<MigrateStoredResponse> {
    const store = requireStore({ store: this.#store, id });

    return migrateStoredConversation({
      store,
      stored: this.#access,
      id,
      isLive: () => this.#isLive(id),
      onProblem: this.#onProblem,
      watch: this.#watch,
    });
  }

  async migrationStatus(id: ConversationId): Promise<MigrationStatus> {
    const store = requireStore({ store: this.#store, id });

    return migrationStatusOf({ store, stored: this.#access, id });
  }
}
