import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

/**
 * Test-only: what the release before items kept: the channels' `opened` entries name no form and a
 * reply is a text event, not an item. A store that rewrites what the writer appends is the data
 * that release left, for a conversation a newer one reopens.
 */
export class EarlierFormStore extends MemoryConversationStore {
  /** Whether the release writing now is the earlier one; a test turns it off when the new one starts. */
  earlier = true;

  override channel(params: Parameters<MemoryConversationStore['channel']>[0]) {
    const log = super.channel(params);

    return {
      append: (entry: ChannelEntry) => log.append(this.earlier ? earlierFormOf(entry) : entry),
      read: (from?: Parameters<typeof log.read>[0]) => log.read(from),
      head: () => log.head(),
    };
  }
}

function earlierFormOf(entry: ChannelEntry): ChannelEntry {
  if (entry.type === 'opened') {
    const { format: _format, ...earlier } = entry;

    return earlier;
  }

  if (entry.type !== 'item') return entry;

  const { channel, cursor, at, item } = nodeItemSchema.parse(entry);

  if (item.kind !== 'message') throw new Error('the stand-in release stores only replies');

  return {
    channel,
    cursor,
    at,
    type: 'event',
    event: { seq: 0, type: 'text_delta', text: item.text },
  };
}
