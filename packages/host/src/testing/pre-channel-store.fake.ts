import type {
  ChannelEntry,
  ConversationStore,
  LegacyStream,
  NewChannel,
} from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { hostTellingProblems, say, scriptedConversations } from './conversations.fake.js';
import { recordedLegacyStream } from './legacy-stream-recording.fake.js';

/**
 * Test-only: a store that counts what only the migration of a conversation stored before the
 * channel layout does (`createChannels` and the history read for it), and refuses the set when
 * `refuse` is set.
 */
export class PreChannelStore extends MemoryConversationStore {
  /** What `createChannels` and `addChannel` are refused with; none lets them through. */
  refuse: Error | undefined;
  creates = 0;
  historyReads = 0;
  /** How many times a conversation's stream was opened for reading. */
  streamReads = 0;
  /** The labels the stream's migration read says it skipped, as a store holding old events would. */
  skipped: readonly string[] = [];
  /** Told each time the stream is opened, before anything is read from it. */
  onStreamRead: (() => void) | undefined;
  /** Awaited when a channel of a created set has been read to its end, with how many have been. */
  afterChannel: ((written: number) => Promise<void>) | undefined;

  /**
   * Each call of `makeCurrent`, with how many streams were opened and sets created before it: a
   * migration that makes the conversation current first is asked before it reads or writes anything.
   */
  madeCurrent: { id: ConversationId; streamReads: number; creates: number }[] = [];
  /** What `makeCurrent` does, as a store that runs the format chain would; it may throw. */
  onMakeCurrent: ((id: ConversationId) => Promise<void>) | undefined;

  override async makeCurrent(id: ConversationId) {
    this.madeCurrent.push({ id, streamReads: this.streamReads, creates: this.creates });
    await this.onMakeCurrent?.(id);

    return super.makeCurrent(id);
  }

  /** How many times the whole store was listed; a migration lists nothing. */
  listings = 0;

  override async list() {
    this.listings += 1;

    return super.list();
  }

  override async createChannels(params: { id: ConversationId; channels: readonly NewChannel[] }) {
    this.creates += 1;

    if (this.refuse) throw this.refuse;

    const channels = params.channels.map(({ channel, entries }, index) => ({
      channel,
      entries: this.#heldAfter({ entries, written: index + 1 }),
    }));

    return super.createChannels({ ...params, channels });
  }

  /** How many times a channel was added to a conversation that had channels. */
  adds = 0;

  override async addChannel(params: { id: ConversationId; channel: NewChannel }) {
    this.adds += 1;

    if (this.refuse) throw this.refuse;

    const { channel, entries } = params.channel;

    return super.addChannel({
      id: params.id,
      channel: { channel, entries: this.#heldAfter({ entries, written: 1 }) },
    });
  }

  override legacyStream(id: ConversationId): LegacyStream {
    const entries = super.legacyStream(id);

    return {
      read: (from) => {
        this.streamReads += 1;
        this.onStreamRead?.();

        return entries.read(from);
      },
    };
  }

  override streamForMigration(
    params: Parameters<MemoryConversationStore['streamForMigration']>[0],
  ) {
    this.streamReads += 1;
    this.onStreamRead?.();

    for (const label of this.skipped) params.onSkipped?.(label);

    return super.streamForMigration(params);
  }

  async *#heldAfter(params: {
    entries: AsyncIterable<ChannelEntry>;
    written: number;
  }): AsyncGenerator<ChannelEntry> {
    yield* params.entries;
    await this.afterChannel?.(params.written);
  }

  override userMessagesForMigration(id: ConversationId) {
    this.historyReads += 1;

    return super.userMessagesForMigration(id);
  }
}

/**
 * Test-only: what the releases before the channel layout kept of conversation `id` of `source`:
 * its index, its stream and the histories of its main session and of every sub-agent the stream
 * names, and no channel.
 */
export async function preChannelCopyOf(params: {
  source: ConversationStore;
  id: ConversationId;
}): Promise<PreChannelStore> {
  const { source, id } = params;
  const store = new PreChannelStore();
  const stored = (await source.list()).find((each) => each.id === id);

  if (!stored) throw new Error('the conversation was not kept');

  await store.writeIndex({ ...stored, status: 'closed' });

  const subAgents = new Set<SessionId>();

  const stream = recordedLegacyStream({ store: source, id });

  for (const entry of stream) {
    if (entry.kind === 'update' && 'parentId' in entry.update.session) {
      subAgents.add(entry.update.session.id);
    }
  }

  store.seedStream({ id, entries: stream });

  for (const session of [undefined, ...subAgents]) {
    for await (const record of source.history({ id, session }).read()) {
      await store.history({ id, session }).append([record]);
    }
  }

  return store;
}

/**
 * Test-only: a conversation as the releases before the channel layout left it: the index, the
 * stream and the main history of a real conversation that answered `prompts` (`one`, `two`...), and
 * no channel. A second host on that store is `conversations`, with `problems` collecting what a
 * reopen tells the app.
 */
export async function preChannelConversation(params: { prompts?: number } = {}) {
  const { prompts = 1 } = params;
  const replies = ['one', 'two', 'three'].slice(0, prompts).map((text) => say(text));
  const source = new MemoryConversationStore();
  const first = scriptedConversations({ store: source, replies });
  const id = await first.conversations.start();

  for (let prompt = 0; prompt < prompts; prompt += 1) {
    await collect(
      (await first.conversations.send({ id, prompt: { text: `ask ${String(prompt)}` } })).events,
    );
  }

  await first.conversations.close(id);

  const store = await preChannelCopyOf({ source, id });

  return { store, id, ...hostTellingProblems(store) };
}
