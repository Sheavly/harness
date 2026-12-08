import { StoreError } from '@sheavly/core/errors/store.errors';
import type {
  ChannelEntry,
  ChannelLog,
  ConversationStore,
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

/** The copy of `id` of `source` with the stream, histories and the channels `keep` names, none given a session id. */
async function copiedWithChannels(params: {
  source: ConversationStore;
  id: ConversationId;
  keep: (channel: string) => boolean;
}): Promise<PreChannelStore> {
  const { source, id, keep } = params;
  const store = await preChannelCopyOf({ source, id });
  const channels: NewChannel[] = (await source.channels(id)).filter(keep).map((channel) => ({
    channel,
    entries: strippedOf(source.channel({ id, channel }).read()),
  }));

  await store.createChannels({ id, channels });

  return store;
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
  return copiedWithChannels({ ...params, keep: () => true });
}

/**
 * Test-only: conversation `id` of `source` as a release that wrote agent channels before there was a
 * tree channel left it: the index, stream, histories and every channel but the tree, no node
 * carrying a session id.
 */
export async function treelessCopyOf(params: {
  source: ConversationStore;
  id: ConversationId;
}): Promise<PreChannelStore> {
  return copiedWithChannels({ ...params, keep: (channel) => channel !== 'tree' });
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
