import path from 'node:path';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type {
  ChannelLog,
  ChannelMigrations,
  ConversationStore,
  DocumentStore,
  HistoryLog,
  LegacyStream,
  MadeCurrent,
} from '@sheavly/core/store/store.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { CONVERSATIONS_FOLDER_NAME } from './format-census.constants.js';
import { CensusWriteRefusedError } from './format-census.errors.js';
import { readChannelFromStart } from './read-only-channel.helper.js';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';

/** A write the census must never make: it ends the run (`CensusWriteRefusedError`). */
function refused(what: string): never {
  throw new CensusWriteRefusedError(what);
}

/**
 * The conversations of one workspace as the format census may reach them: only what a step's
 * `applies` and `satisfied` read, and nothing that writes. The reads go through the raw store
 * (the index, the stream's two readers, the channel listing and the replacement's marker); a
 * channel is read by the census's own reader, which writes no index cache; every other method
 * (a handle for history, shell, queue, outputs or attachments, a write of the index, a rename, a
 * delete, a new channel, `makeCurrent`) throws `CensusWriteRefusedError`, so a check that reaches
 * for one stops the run loudly and the census cannot write by construction. The raw store is
 * private to this view.
 */
export class ReadOnlyConversationStore implements ConversationStore {
  readonly #raw: FileConversationStore;
  readonly #conversations: string;

  /** `workspace` is the workspace's folder, which holds `conversations/<id>`. */
  constructor(workspace: string) {
    this.#raw = new FileConversationStore({ folder: workspace, onProblem: () => undefined });
    this.#conversations = path.join(workspace, CONVERSATIONS_FOLDER_NAME);
  }

  legacyStream(id: ConversationId): LegacyStream {
    return this.#raw.legacyStream(id);
  }

  userMessagesForMigration(id: ConversationId): AsyncIterable<HistoryRecord> {
    return this.#raw.userMessagesForMigration(id);
  }

  streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncIterable<LegacyStreamEntry> {
    return this.#raw.streamForMigration(params);
  }

  async channels(id: ConversationId): Promise<string[]> {
    return this.#raw.channels(id);
  }

  async list(): Promise<StoredConversation[]> {
    return this.#raw.list();
  }

  async get(id: ConversationId): Promise<StoredConversation | undefined> {
    return this.#raw.get(id);
  }

  channel(params: { id: ConversationId; channel: string }): ChannelLog {
    return {
      append: async () => refused('channel.append'),
      head: async () => refused('channel.head'),
      read: (from = 'start') =>
        from === 'start'
          ? readChannelFromStart({ conversations: this.#conversations, ...params })
          : refused('channel.read from a cursor'),
    };
  }

  migrateChannels(id: ConversationId): ChannelMigrations {
    const migrations = this.#raw.migrateChannels(id);

    return {
      unfinished: async () => migrations.unfinished(),
      pending: async () => migrations.pending(),
      originals: async () => migrations.originals(),
      readOriginal: (channel) => migrations.readOriginal(channel),
      statChannels: async () => migrations.statChannels(),
      unreadable: async () => migrations.unreadable(),
      replace: async () => refused('migrateChannels.replace'),
      noteUnreadable: async () => refused('migrateChannels.noteUnreadable'),
    };
  }

  history(): HistoryLog {
    return refused('history');
  }

  shell(): DocumentStore {
    return refused('shell');
  }

  queue(): DocumentStore {
    return refused('queue');
  }

  outputs(): OutputStore {
    return refused('outputs');
  }

  attachments(): AttachmentStore {
    return refused('attachments');
  }

  async createChannels(): Promise<{ created: boolean }> {
    return refused('createChannels');
  }

  async addChannel(): Promise<{ created: boolean }> {
    return refused('addChannel');
  }

  async writeIndex(_conversation: StoredConversation): Promise<void> {
    refused('writeIndex');
  }

  async rename(_params: { id: ConversationId; title: string }): Promise<void> {
    refused('rename');
  }

  async delete(_id: ConversationId): Promise<void> {
    refused('delete');
  }

  async makeCurrent(): Promise<MadeCurrent> {
    return refused('makeCurrent');
  }
}
