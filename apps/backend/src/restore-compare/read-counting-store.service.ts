import type { ChannelEntry, ChannelLog, LegacyStream } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';

/**
 * A file store that counts the bytes its stream and its channels hand out when they are read (an
 * entry's JSON, as the file holds it), so a comparison can say how much each way of restoring read.
 * It changes nothing else.
 */
export class ReadCountingStore extends FileConversationStore {
  streamBytes = 0;
  channelBytes = 0;

  override legacyStream(id: ConversationId): LegacyStream {
    const stream = super.legacyStream(id);

    return { read: (from) => this.#counted({ entries: stream.read(from), into: 'streamBytes' }) };
  }

  override channel(params: { id: ConversationId; channel: string }): ChannelLog {
    const log = super.channel(params);
    const read: ChannelLog['read'] = (from) =>
      this.#counted({ entries: log.read(from), into: 'channelBytes' });

    return { append: log.append.bind(log), head: log.head.bind(log), read };
  }

  async *#counted<Entry extends LegacyStreamEntry | ChannelEntry>(params: {
    entries: AsyncIterable<Entry>;
    into: 'streamBytes' | 'channelBytes';
  }): AsyncGenerator<Entry> {
    for await (const entry of params.entries) {
      this[params.into] += JSON.stringify(entry).length + 1;
      yield entry;
    }
  }
}
