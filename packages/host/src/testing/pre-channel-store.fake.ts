import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type {
  ChannelEntry,
  ConversationStore,
  HistoryLog,
  MadeCurrent,
  NewChannel,
} from '@sheavly/core/store/store.types';
import { madeCurrentAsItWas } from '@sheavly/core/store/store.utils';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { LegacyStreamEntry } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form.types';
import { ExistingChannelsTree } from '@sheavly/runtime/migration/pre-channel/pre-channel-existing.service';
import { PreChannelBuilder } from '@sheavly/runtime/migration/pre-channel/pre-channel-builder.service';
import { SkippedEntryTally } from '@sheavly/runtime/migration/pre-channel/pre-channel-skipped.service';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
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

  /** Cleared for a conversation the chain could not take (a half form): nothing then builds channels. */
  chainEnabled = true;

  /** The conversations the simulated chain has been through, as a store that runs it keeps them current. */
  readonly #chained = new Set<ConversationId>();

  /** Each conversation's old stream: the store has no port for one, so this fake keeps it itself. */
  readonly #streams = new Map<ConversationId, LegacyStreamEntry[]>();

  /**
   * Gives conversation `id` a stream of the earlier form, replacing what it had: nothing but a
   * test writes one, and only the simulated chain of this store reads it.
   */
  seedStream(params: { id: ConversationId; entries: readonly LegacyStreamEntry[] }): void {
    this.#streams.set(params.id, structuredClone([...params.entries]));
  }

  /** The old stream of conversation `id`, as seeded: empty for one that has none. */
  streamOf(id: ConversationId): LegacyStreamEntry[] {
    return structuredClone(this.#streams.get(id) ?? []);
  }

  /** The entries of the stream, one at a time: what `ExistingChannelsTree` reads of it. */
  async *stream(id: ConversationId): AsyncGenerator<LegacyStreamEntry> {
    this.streamReads += 1;
    this.onStreamRead?.();
    yield* this.streamOf(id);
  }

  override async delete(id: ConversationId): Promise<void> {
    await super.delete(id);
    this.#streams.delete(id);
  }

  override async makeCurrent(id: ConversationId): Promise<MadeCurrent> {
    this.madeCurrent.push({ id, streamReads: this.streamReads, creates: this.creates });
    await this.onMakeCurrent?.(id);

    return this.#chain(id);
  }

  /**
   * What the format chain's first steps make of a conversation of the earlier form, as a store that
   * runs it does at the first call that reads the conversation: its channels built from the
   * stream, or its tree from the stream and its agent channels. A failure is the chain's refusal
   * (`upgrade_failed`), as for the real store.
   */
  async #chain(id: ConversationId): Promise<MadeCurrent> {
    if (!this.chainEnabled || this.#chained.has(id)) return madeCurrentAsItWas();

    this.#chained.add(id);

    try {
      return await this.#runSteps(id);
    } catch (caughtError) {
      this.#chained.delete(id);

      if (caughtError instanceof ConversationFormatError) throw caughtError;

      throw new ConversationFormatError({
        format: 'upgrade_failed',
        message: `Conversation ${id} could not be upgraded`,
        cause: caughtError,
      });
    }
  }

  async #runSteps(id: ConversationId): Promise<MadeCurrent> {
    const channels = await super.channels(id);
    const conversation = (await super.list()).find((each) => each.id === id);
    const hasEntry = this.streamOf(id).length > 0;

    if (channels.includes(TREE_CHANNEL_NAME) || !hasEntry || !conversation) {
      return madeCurrentAsItWas();
    }

    if (channels.length > 0) {
      const { tree } = await new ExistingChannelsTree({ store: this, id }).build(conversation);

      await this.addChannel({ id, channel: tree });

      return { from: 1, to: 5, steps: 4, current: true };
    }

    const skipped = new SkippedEntryTally();
    const set = await PreChannelBuilder.build({
      conversation,
      stream: () => this.#streamForMigration({ id, onSkipped: (label) => skipped.note(label) }),
      skippedEntries: () => skipped.total,
      skippedByType: () => skipped.counts(),
      history: () => this.#userMessages(id),
    });

    await this.createChannels({ id, channels: set.channels });

    return { from: 0, to: 5, steps: 5, current: true };
  }

  override history(params: Parameters<MemoryConversationStore['history']>[0]): HistoryLog {
    const log = super.history(params);

    return {
      ...log,
      read: (from) => this.#readAfterChain({ id: params.id, entries: log.read(from) }),
    };
  }

  override async channels(id: ConversationId): Promise<string[]> {
    await this.#chain(id);

    return super.channels(id);
  }

  async *#readAfterChain<T>(params: {
    id: ConversationId;
    entries: AsyncIterable<T>;
  }): AsyncGenerator<T> {
    await this.#chain(params.id);
    yield* params.entries;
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

  /** Every entry, after telling the skipped labels this store was given: it holds only valid ones. */
  #streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncGenerator<LegacyStreamEntry> {
    for (const label of this.skipped) params.onSkipped?.(label);

    return this.stream(params.id);
  }

  async *#heldAfter(params: {
    entries: AsyncIterable<ChannelEntry>;
    written: number;
  }): AsyncGenerator<ChannelEntry> {
    yield* params.entries;
    await this.afterChannel?.(params.written);
  }

  /** The main history's user records, counted: the migration to channels joins prompts to runs with them. */
  async *#userMessages(id: ConversationId): AsyncGenerator<HistoryRecord> {
    this.historyReads += 1;

    for await (const record of super.history({ id }).read()) {
      if (record.entry.role === 'user') yield record;
    }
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
 * Test-only: a store that keeps only the index entry of conversation `id` of `source`: a
 * conversation with no stream and no channel.
 */
export async function indexOnlyCopyOf(params: {
  source: ConversationStore;
  id: ConversationId;
}): Promise<PreChannelStore> {
  const stored = await params.source.get(params.id);

  if (!stored) throw new Error('the conversation was not kept');

  const store = new PreChannelStore();

  await store.writeIndex(stored);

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
