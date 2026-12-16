import path from 'node:path';
import type { ChannelLog, ChannelMigrations } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrationStepHook } from '../conversation-store/channel-migration.types.js';
import { ConversationChannels } from '../conversation-store/conversation-channels.service.js';
import { DEFAULT_CHANNEL_LIMITS } from '../conversation-store/conversation-store.constants.js';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/**
 * Test-only: the real file store whose channel replacement reports each of its steps to `step`
 * (`failAt`, `dieAt`), so a test can cut a replacement short at a commit point inside a chain
 * run. The channel reads and the replacement go through one `ConversationChannels` per
 * conversation, as the real store's do, so the replacement and the readers see one another.
 */
export class MigrationHookStore extends FileConversationStore {
  readonly #conversations: string;
  readonly #step: MigrationStepHook | undefined;
  readonly #views = new Map<ConversationId, ConversationChannels>();

  constructor(params: { folder: string; step?: MigrationStepHook }) {
    super({ folder: params.folder, onProblem: () => undefined });
    this.#conversations = path.join(params.folder, 'conversations');
    this.#step = params.step;
  }

  override channel(params: { id: ConversationId; channel: string }): ChannelLog {
    return this.#viewOf(params.id).logOf(params.channel);
  }

  override async channels(id: ConversationId): Promise<string[]> {
    return this.#viewOf(id).names();
  }

  override migrateChannels(id: ConversationId): ChannelMigrations {
    return this.#viewOf(id).migrations(this.#step ? { step: this.#step } : {});
  }

  #viewOf(id: ConversationId): ConversationChannels {
    const known = this.#views.get(id);

    if (known) return known;

    const view = new ConversationChannels({
      folder: path.join(this.#conversations, id),
      limits: DEFAULT_CHANNEL_LIMITS,
    });

    this.#views.set(id, view);

    return view;
  }
}
