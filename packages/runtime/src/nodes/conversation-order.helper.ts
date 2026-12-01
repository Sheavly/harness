import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { orderSchema } from '@sheavly/protocol/channel/cursor.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ORDER_READ_BATCH, UNREADABLE_ORDER_GUARD } from './nodes.constants.js';

/** What reading one channel's newest entry found: its `order`, none, or that it could not be read. */
type NewestOrder = { order: number | undefined } | { unreadable: true };

/**
 * The first `order` a conversation being reopened may hand out, from what its channels stored: one
 * past the highest `order` of any channel, so it never goes back or repeats. Each channel's own
 * numbers only rise, so its newest entry holds its highest: one small read per channel (a
 * conversation has at most 5,000), `ORDER_READ_BATCH` at a time, and no channel is read whole. That
 * includes the channels the reopen reads for nothing else, a sub-agent's or a command's that ended
 * long ago. A channel stored before the stamp existed has no number and counts for none; a
 * conversation with none starts at 0.
 *
 * A channel whose newest entry cannot be read (a damaged file, a disk that fails), or a store that
 * cannot list the channels, leaves a number unknown: the counter then starts
 * `UNREADABLE_ORDER_GUARD` past the highest it did read, rather than at a number the unread channel
 * may already hold. The result never exceeds `Number.MAX_SAFE_INTEGER`, the most an `order` may be.
 * Throws what is not a `StoreError`.
 *
 * The counter never repeats or goes back only while no release that does not stamp has written to
 * the conversation after it was stamped: such a release leaves a channel's newest entry with no
 * number, and a later release may then repeat a stored one.
 */
export async function readNextOrder(params: {
  store: Pick<ConversationStore, 'channel' | 'channels'>;
  id: ConversationId;
}): Promise<number> {
  const { store, id } = params;
  let highest = -1;
  let complete = true;

  for (const each of await readNewestOrders({ store, id })) {
    if ('unreadable' in each) complete = false;
    else highest = Math.max(highest, each.order ?? -1);
  }

  return Math.min(highest + 1 + (complete ? 0 : UNREADABLE_ORDER_GUARD), Number.MAX_SAFE_INTEGER);
}

/** One result per stored channel; one `unreadable` result alone when the channels cannot be listed. */
async function readNewestOrders(params: {
  store: Pick<ConversationStore, 'channel' | 'channels'>;
  id: ConversationId;
}): Promise<NewestOrder[]> {
  const { store, id } = params;
  let channels: string[];

  try {
    channels = await store.channels(id);
  } catch (caughtError) {
    if (!(caughtError instanceof StoreError)) throw caughtError;

    return [{ unreadable: true }];
  }

  const found: NewestOrder[] = [];

  for (let start = 0; start < channels.length; start += ORDER_READ_BATCH) {
    const batch = channels.slice(start, start + ORDER_READ_BATCH);

    found.push(
      ...(await Promise.all(batch.map((channel) => newestOrderOf({ store, id, channel })))),
    );
  }

  return found;
}

/**
 * The `order` of `channel`'s newest entry. An invalid `order` on it (no whole number from 0 up to
 * `Number.MAX_SAFE_INTEGER`) counts as none, and so does a newest entry with no `order`.
 */
async function newestOrderOf(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  channel: string;
}): Promise<NewestOrder> {
  const { store, id, channel } = params;

  try {
    for await (const entry of store.channel({ id, channel }).read({ tail: 1 })) {
      const parsed = orderSchema.safeParse(entry.order);

      return { order: parsed.success ? parsed.data : undefined };
    }

    return { order: undefined };
  } catch (caughtError) {
    if (!(caughtError instanceof StoreError)) throw caughtError;

    return { unreadable: true };
  }
}
