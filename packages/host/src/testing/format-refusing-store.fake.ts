import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

/**
 * Test-only: a `MemoryConversationStore` that, once told to, refuses to give a conversation's
 * channels, history or title as the file store does for a conversation stored in a newer form: with
 * a `ConversationFormatError` whose message names the conversation by id and holds nothing else.
 */
export class FormatRefusingStore extends MemoryConversationStore {
  #refusing = false;

  /** The one line this store refuses with for conversation `id`. */
  static lineFor(id: ConversationId): string {
    return `Conversation ${id} is stored in format 9, newer than the format 0 this program reads: update the program to open it. It was not changed`;
  }

  /** From now on every call that reads or writes a conversation is refused. */
  refuseNewerForm(): void {
    this.#refusing = true;
  }

  override async channels(id: ConversationId): Promise<string[]> {
    this.#refuseWhenAsked(id);

    return super.channels(id);
  }

  override history(params: Parameters<MemoryConversationStore['history']>[0]): HistoryLog {
    const log = super.history(params);

    return {
      ...log,
      read: (from) => this.#readRefusing({ id: params.id, entries: log.read(from) }),
    };
  }

  async *#readRefusing(params: {
    id: ConversationId;
    entries: AsyncIterable<HistoryRecord>;
  }): AsyncGenerator<HistoryRecord> {
    this.#refuseWhenAsked(params.id);
    yield* params.entries;
  }

  override async makeCurrent(id: ConversationId) {
    this.#refuseWhenAsked(id);

    return super.makeCurrent(id);
  }

  override async rename(params: { id: ConversationId; title: string }): Promise<void> {
    this.#refuseWhenAsked(params.id);
    await super.rename(params);
  }

  #refuseWhenAsked(id: ConversationId): void {
    if (!this.#refusing) return;

    throw new ConversationFormatError({
      format: 'newer_version',
      message: FormatRefusingStore.lineFor(id),
    });
  }
}
