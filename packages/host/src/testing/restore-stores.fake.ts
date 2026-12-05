import { StoreError } from '@sheavly/core/errors/store.errors';
import type {
  ChannelEntry,
  ChannelLog,
  ConversationStore,
  EntryStore,
  NewChannel,
} from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { preChannelCopyOf } from './pre-channel-store.fake.js';
import type { PreChannelStore } from './pre-channel-store.fake.js';

/** `entry` as a conversation stored before the session id was written holds it: its node has none. */
function withoutSessionId(entry: ChannelEntry): ChannelEntry {
  const { node } = entry;

  if (typeof node !== 'object' || node === null || !('sessionId' in node)) return entry;

  const { sessionId: _written, ...rest } = node;

  return { ...entry, node: rest };
}

async function* strippedOf(entries: AsyncIterable<ChannelEntry>): AsyncGenerator<ChannelEntry> {
  for await (const entry of entries) yield withoutSessionId(entry);
}

/**
 * Test-only: conversation `id` of `source` as a release that wrote channels but no session id left
 * it: the same index, stream, histories and channels, with every node the channels hold lacking its
 * session id (the `session_released` entries keep theirs, which name no node).
 */
export async function idlessCopyOf(params: {
  source: ConversationStore;
  id: ConversationId;
}): Promise<PreChannelStore> {
  const { source, id } = params;
  const store = await preChannelCopyOf({ source, id });
  const channels: NewChannel[] = (await source.channels(id)).map((channel) => ({
    channel,
    entries: strippedOf(source.channel({ id, channel }).read()),
  }));

  await store.createChannels({ id, channels });

  return store;
}

/**
 * Test-only: a store whose stream, once `damage` is called, is as a file with a gap in it leaves
 * it: `next` trusts the newest line (it counts nothing before it), and an append counts the file
 * and refuses it, as `AppendLog` does, so the stream can be read from its end and not written to.
 */
export class GappedStreamStore extends MemoryConversationStore {
  #damaged = false;

  /** From now on the stream has a gap in it. */
  damage(): void {
    this.#damaged = true;
  }

  override entries(id: ConversationId): EntryStore {
    const entries = super.entries(id);

    return {
      append: async (entry) => {
        if (!this.#damaged) return entries.append(entry);

        throw new StoreError({
          reason: 'failed',
          message: `Stream of ${id} skips from 1 to ${String(entry.seq)}`,
        });
      },
      next: async () => entries.next(),
      read: (from) => entries.read(from),
    };
  }
}

/**
 * Test-only: a store that counts the entries each channel hands out when it is read, and that cannot
 * read the end of the channels in `unreadable`: a read of their newest entries (`tail`) fails as a
 * disk that fails does, and a read from the start is as it was.
 */
export class ReadCountingStore extends MemoryConversationStore {
  /** The entries read from each channel so far, by channel name. */
  readonly read = new Map<string, number>();
  /** The names of the channels whose end cannot be read. */
  readonly unreadable = new Set<string>();

  override channel(params: { id: ConversationId; channel: string }): ChannelLog {
    const log = super.channel(params);
    const { channel } = params;

    return {
      append: async (entry) => log.append(entry),
      head: async () => log.head(),
      read: (from) => {
        if (typeof from === 'object' && 'tail' in from && this.unreadable.has(channel)) {
          throw new StoreError({ reason: 'failed', message: 'The disk failed' });
        }

        return this.#counted({ entries: log.read(from), channel });
      },
    };
  }

  async *#counted(params: {
    entries: AsyncIterable<ChannelEntry>;
    channel: string;
  }): AsyncGenerator<ChannelEntry> {
    for await (const entry of params.entries) {
      this.read.set(params.channel, (this.read.get(params.channel) ?? 0) + 1);
      yield entry;
    }
  }
}
