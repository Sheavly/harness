import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readNextOrder } from './conversation-order.helper.js';

/**
 * One conversation's write order: a counter that gives each durable entry of any of its channels
 * (the tree, the usage channel, every node's) the next number as the writer is told the entry, so
 * the numbers rise strictly across all of them in the order the writers decided things. It is an
 * integer in memory, one per conversation; a reopened conversation makes it from what its channels
 * stored (`ConversationOrder.readStored`) so it never goes back or repeats.
 *
 * The stamp is the order things were told in, not the order the disk finished them: two channels'
 * writes can complete the other way round. `stamp` is the one place an entry gets its `order`, and
 * every writer calls it, so a new writer takes the counter it is given and cannot forget it.
 */
export class ConversationOrder {
  #next: number;

  /** `next` is the number the first entry stamped gets: 0 for a new conversation. */
  constructor(next = 0) {
    this.#next = next;
  }

  /**
   * The counter of conversation `id` being reopened: it goes on one past the highest `order` any of
   * its stored channels holds (`readNextOrder`), and a conversation stored before the stamp
   * existed starts at 0. Call it before any writer exists, since the stored channels are the
   * previous process's. It never repeats or goes back only while no release that does not stamp has
   * written to the conversation after it was stamped; if one did, a later release may repeat a
   * stored order, and a replay orders those entries by `at`, channel and cursor.
   */
  static async readStored(params: {
    store: Pick<ConversationStore, 'channel' | 'channels'>;
    id: ConversationId;
  }): Promise<ConversationOrder> {
    return new ConversationOrder(await readNextOrder(params));
  }

  /**
   * `entry` with the next number as its `order`, replacing any it had. The counter saturates at
   * `Number.MAX_SAFE_INTEGER`, the most an `order` may be, and never throws: a write must not fail
   * because of the counter. Once there, entries tie on `order` and a reader orders them by `at`,
   * channel and cursor.
   */
  stamp(entry: ChannelEntry): ChannelEntry {
    const order = Math.min(this.#next, Number.MAX_SAFE_INTEGER);

    this.#next = Math.min(order + 1, Number.MAX_SAFE_INTEGER);

    return { ...entry, order };
  }
}
