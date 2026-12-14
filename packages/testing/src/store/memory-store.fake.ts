import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type {
  ChannelLimits,
  ChannelLog,
  ChannelMigrations,
  ConversationStore,
  DocumentStore,
  HistoryLog,
  LegacyStream,
  MadeCurrent,
  NewChannel,
} from '@sheavly/core/store/store.types';
import { madeCurrentAsItWas } from '@sheavly/core/store/store.utils';
import { MemoryChannels } from './memory-channels.fake.js';
import { MemoryOutputStore } from './memory-output.fake.js';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';

/**
 * Test-only: a `ConversationStore` in memory, with the same rules as a real one (history in
 * `seq` order with no gaps, an index per conversation, `StoreError` on failure). `failWith`
 * makes every following write reject, as a full disk does, so a test can see what the host does
 * when storage fails.
 */
export class MemoryConversationStore implements ConversationStore {
  readonly #entries = new Map<ConversationId, LegacyStreamEntry[]>();
  readonly #index = new Map<ConversationId, StoredConversation>();
  readonly #shells = new Map<ConversationId, unknown>();
  readonly #outputs = new Map<ConversationId, OutputStore>();
  readonly #attachments = new Map<ConversationId, MemoryAttachments>();
  /** Deleted conversations, so their attachments stay retired (an id is never reused). */
  readonly #deleted = new Set<ConversationId>();
  readonly #queues = new Map<ConversationId, unknown>();
  /** Durable history logs by `<conversation>/<session>`. */
  readonly #logs = new Map<string, HistoryRecord[]>();
  readonly #channels: MemoryChannels;
  #failure: Error | undefined;

  /** `limits` are what a conversation's channels may hold, as a real store's; none by default. */
  constructor(params: { limits?: Partial<ChannelLimits> } = {}) {
    this.#channels = new MemoryChannels({
      limits: params.limits,
      assertWritable: () => this.#assertWritable(),
    });
  }

  /** Every following write rejects with a `StoreError` caused by `error`; `undefined` mends it. */
  failWith(error: Error | undefined): void {
    this.#failure = error;
  }

  channel(params: { id: ConversationId; channel: string }): ChannelLog {
    return this.#channels.logOf(params);
  }

  async channels(id: ConversationId): Promise<string[]> {
    return this.#channels.namesOf(id);
  }

  migrateChannels(id: ConversationId): ChannelMigrations {
    return this.#channels.migrationsOf(id);
  }

  async createChannels(params: {
    id: ConversationId;
    channels: readonly NewChannel[];
  }): Promise<{ created: boolean }> {
    this.#assertWritableAndStored(params.id);

    return this.#channels.createSet(params);
  }

  async addChannel(params: {
    id: ConversationId;
    channel: NewChannel;
  }): Promise<{ created: boolean }> {
    this.#assertWritableAndStored(params.id);

    return this.#channels.addOne(params);
  }

  #assertWritableAndStored(id: ConversationId): void {
    this.#assertWritable();

    if (!this.#index.has(id)) {
      throw new StoreError({
        reason: 'not_found',
        message: `No stored conversation ${id}: it was deleted, or never kept`,
      });
    }
  }

  legacyStream(id: ConversationId): LegacyStream {
    return { read: (from = 0) => this.#read({ id, from }) };
  }

  /**
   * Gives conversation `id` a stream of the earlier form, for a test of what still reads one (the
   * migration, the fallback reopen). Nothing but a test writes a stream any more, so there is no
   * other way to have one. It takes the entries as they are, in `seq` order, and replaces what the
   * conversation had.
   */
  seedStream(params: { id: ConversationId; entries: readonly LegacyStreamEntry[] }): void {
    this.#entries.set(params.id, structuredClone([...params.entries]));
  }

  history(params: { id: ConversationId; session?: SessionId | undefined }): HistoryLog {
    const key = `${params.id}/${params.session ?? ''}`;

    return {
      append: async (records) => {
        const stored = this.#logs.get(key) ?? [];

        this.#assertWritable();

        records.forEach((record, offset) => {
          if (record.seq !== stored.length + offset) {
            throw new StoreError({
              reason: 'out_of_order',
              message: `History ${key} expected record ${String(stored.length + offset)}, got ${String(record.seq)}`,
            });
          }
        });
        this.#logs.set(key, [...stored, ...structuredClone([...records])]);
      },
      read: (from = 0) => this.#readLog({ key, from }),
    };
  }

  /** The main history's user records: a memory store has no older form to read. */
  async *userMessagesForMigration(id: ConversationId): AsyncGenerator<HistoryRecord> {
    for await (const record of this.#readLog({ key: `${id}/`, from: 0 })) {
      if (record.entry.role === 'user') yield record;
    }
  }

  /** Every entry: a memory store holds only entries that are valid, so none is ever skipped. */
  async *streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncGenerator<LegacyStreamEntry> {
    yield* this.#read({ id: params.id, from: 0 });
  }

  async *#readLog(params: { key: string; from: number }): AsyncGenerator<HistoryRecord> {
    yield* (this.#logs.get(params.key) ?? [])
      .slice(params.from)
      .map((record) => structuredClone(record));
  }

  shell(id: ConversationId): DocumentStore {
    return this.#documentOf({ documents: this.#shells, id });
  }

  queue(id: ConversationId): DocumentStore {
    return this.#documentOf({ documents: this.#queues, id });
  }

  #documentOf(params: { documents: Map<ConversationId, unknown>; id: ConversationId }) {
    const { documents, id } = params;

    return {
      load: async () => structuredClone(documents.get(id)),
      update: async (change: (current: unknown) => unknown) => {
        this.#assertWritable();
        const next = change(structuredClone(documents.get(id)));

        if (next !== undefined) documents.set(id, structuredClone(next));
      },
    };
  }

  outputs(id: ConversationId): OutputStore {
    const known = this.#outputs.get(id);

    if (known) return known;

    const store = new MemoryOutputStore();

    this.#outputs.set(id, store);

    return store;
  }

  /**
   * Conversation `id`'s attachments. As in the file store, one that was deleted gets a retired
   * store (a put is `unavailable`, nothing is found), never a working one. Unlike the file store,
   * a put for a conversation never stored works: this fake does not know which folders exist.
   */
  attachments(id: ConversationId): MemoryAttachments {
    const known = this.#attachments.get(id);

    if (known) return known;

    const store = new MemoryAttachments(
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      () => this.#failure,
    );

    if (this.#deleted.has(id)) {
      store.retire();

      return store;
    }

    this.#attachments.set(id, store);

    return store;
  }

  async makeCurrent(_id: ConversationId): Promise<MadeCurrent> {
    return madeCurrentAsItWas();
  }

  async list(): Promise<StoredConversation[]> {
    return [...this.#index.values()].sort((a, b) => a.startedAt - b.startedAt);
  }

  async get(id: ConversationId): Promise<StoredConversation | undefined> {
    return this.#index.get(id);
  }

  async writeIndex(conversation: StoredConversation): Promise<void> {
    this.#assertWritable();
    this.#index.set(conversation.id, conversation);
  }

  async rename(params: { id: ConversationId; title: string }): Promise<void> {
    const stored = this.#index.get(params.id);

    this.#assertWritable();

    if (!stored) {
      throw new StoreError({
        reason: 'not_found',
        message: `No stored conversation ${params.id}: it was deleted, or never kept`,
      });
    }

    this.#index.set(params.id, { ...stored, title: params.title, titleSource: 'user' });
  }

  async delete(id: ConversationId): Promise<void> {
    this.#assertWritable();
    this.#entries.delete(id);
    this.#channels.delete(id);
    this.#shells.delete(id);
    this.#outputs.delete(id);
    this.#attachments.get(id)?.retire();
    this.#attachments.delete(id);
    this.#deleted.add(id);
    this.#queues.delete(id);

    for (const key of [...this.#logs.keys()]) {
      if (key.startsWith(`${id}/`)) this.#logs.delete(key);
    }

    this.#index.delete(id);
  }

  async *#read(params: { id: ConversationId; from: number }): AsyncGenerator<LegacyStreamEntry> {
    yield* (this.#entries.get(params.id) ?? []).slice(params.from).map((e) => structuredClone(e));
  }

  #assertWritable(): void {
    if (this.#failure) {
      throw new StoreError({
        reason: 'failed',
        message: `Storage failed: ${this.#failure.message}`,
        cause: this.#failure,
      });
    }
  }
}
