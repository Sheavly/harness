import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

/**
 * Test-only: what the release before the write order kept: its channels' entries carry no `order`.
 * A store that drops the stamp from what the writers append is the data that release left, for a
 * conversation a newer one reopens.
 */
export class UnstampedStore extends MemoryConversationStore {
  /** Whether the release writing now is the earlier one; a test turns it off when the new one starts. */
  earlier = true;

  override channel(params: Parameters<MemoryConversationStore['channel']>[0]) {
    const log = super.channel(params);

    return {
      append: (entry: ChannelEntry) => {
        const { order: _order, ...unstamped } = entry;

        return log.append(this.earlier ? unstamped : entry);
      },
      read: (from?: Parameters<typeof log.read>[0]) => log.read(from),
      head: () => log.head(),
    };
  }
}
