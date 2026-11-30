import { StoreError } from '@sheavly/core/errors/store.errors';
import type {
  ChannelEntry,
  ChannelMigrations,
  ChannelReplacement,
  ChannelStat,
  UnreadableRecord,
} from '@sheavly/core/store/store.types';
import {
  assertChannelName,
  assertChannelReplacements,
  checkedChannelEntries,
} from '@sheavly/core/store/store.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/** What the migrations of one conversation work on: the channels' state, shared with the store. */
type MemoryMigrationState = {
  id: ConversationId;
  /** Each channel's log and its bytes, by `<conversation>/<channel>`. */
  logs: Map<string, ChannelEntry[]>;
  bytes: Map<string, number>;
  /** The channels that refused an entry for a limit. */
  full: Set<string>;
  /** The kept original logs, by the same key. */
  originals: Map<string, ChannelEntry[]>;
  /** When each channel was last written, by the same key: a counter, so every write differs. */
  mtimes: Map<string, number>;
  /** Moves the counter on and gives its value. */
  touch: () => number;
  /** What `noteUnreadable` kept, by conversation. */
  records: Map<ConversationId, UnreadableRecord>;
  channelBytes: number;
  assertWritable: () => void;
};

/**
 * Test-only: the `ChannelMigrations` of a `MemoryConversationStore` conversation, held to the same
 * rules as the file store's: every new log checked with the append rule, the channel size
 * respected, all or none replaced, the originals kept apart (not channels, not counted) and never
 * replaced by a second replacement. Memory has no crash, so nothing is ever `unfinished`.
 */
export class MemoryChannelMigrations implements ChannelMigrations {
  readonly #state: MemoryMigrationState;

  constructor(state: MemoryMigrationState) {
    this.#state = state;
  }

  async unfinished(): Promise<boolean> {
    return false;
  }

  async pending(): Promise<string[]> {
    return [];
  }

  async originals(): Promise<string[]> {
    const prefix = `${this.#state.id}/`;

    return [...this.#state.originals.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));
  }

  async *readOriginal(channel: string): AsyncGenerator<ChannelEntry> {
    assertChannelName(channel);

    const original = this.#state.originals.get(this.#keyOf(channel));

    if (!original) {
      throw new StoreError({
        reason: 'failed',
        message: `Channel ${channel} has no original log held`,
      });
    }

    yield* original.map((entry) => structuredClone(entry));
  }

  async replace(params: { channels: readonly ChannelReplacement[] }): Promise<void> {
    const { channels } = params;

    this.#state.assertWritable();
    assertChannelReplacements(channels);

    for (const { channel } of channels) this.#assertReplaceable(channel);

    // All are written and checked before one is swapped in, so a refused log changes nothing.
    const written = new Map<string, ChannelEntry[]>();

    for (const { channel, entries } of channels) {
      written.set(channel, await this.#checked({ channel, entries }));
    }

    for (const [channel, entries] of written) {
      const key = this.#keyOf(channel);

      this.#state.originals.set(key, this.#state.logs.get(key) ?? []);
      this.#state.logs.set(key, entries);
      this.#state.bytes.set(key, sizeOfLog(entries));
      this.#state.mtimes.set(key, this.#state.touch());
      this.#state.full.delete(key);
    }
  }

  async statChannels(): Promise<ChannelStat[]> {
    const prefix = `${this.#state.id}/`;

    return [...this.#state.logs]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entries]) => ({
        channel: key.slice(prefix.length),
        size: sizeOfLog(entries),
        mtimeMs: this.#state.mtimes.get(key) ?? 0,
      }));
  }

  async unreadable(): Promise<UnreadableRecord | undefined> {
    return structuredClone(this.#state.records.get(this.#state.id));
  }

  async noteUnreadable(record: UnreadableRecord): Promise<void> {
    if (record.channels.length === 0 && record.failure === undefined) {
      this.#state.records.delete(this.#state.id);

      return;
    }

    this.#state.records.set(this.#state.id, structuredClone(record));
  }

  #assertReplaceable(channel: string): void {
    const key = this.#keyOf(channel);

    if (!this.#state.logs.has(key)) {
      throw new StoreError({
        reason: 'failed',
        message: `Channel ${channel} has no log to replace`,
      });
    }

    if (this.#state.originals.has(key)) {
      throw new StoreError({
        reason: 'failed',
        message: `Channel ${channel} was already replaced: its original is kept, and its log is the new one`,
      });
    }
  }

  async #checked(params: { channel: string } & Pick<ChannelReplacement, 'entries'>) {
    const kept: ChannelEntry[] = [];
    let size = 0;

    for await (const entry of checkedChannelEntries(params)) {
      kept.push(entry);
      size += sizeOfLog([entry]);

      if (size > this.#state.channelBytes) {
        throw new StoreError({
          reason: 'quota',
          message: `The new log of channel ${params.channel} is past the size of a channel`,
        });
      }
    }

    return kept;
  }

  #keyOf(channel: string): string {
    return `${this.#state.id}/${channel}`;
  }
}

/** What a log costs: its lines, as a file keeps them. */
function sizeOfLog(entries: readonly ChannelEntry[]): number {
  return entries.reduce((sum, entry) => sum + Buffer.byteLength(JSON.stringify(entry)) + 1, 0);
}
