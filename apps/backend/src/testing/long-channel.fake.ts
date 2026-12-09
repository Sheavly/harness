import { z } from 'zod';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/**
 * Test-only: writes a channel `channel` of `count` entries (`opened`, `count - 2` `updated`,
 * `closed`) into conversation `id` of `store`, for the node `opened` opened, under another id: a
 * channel no writer has, as one a stopped server left, which is read from the store. It is in the
 * item form, so the format chain finds nothing to convert in it.
 */
export async function appendLongChannel(params: {
  store: ConversationStore;
  id: ConversationId;
  channel: string;
  count: number;
  opened: ChannelEntry;
}): Promise<void> {
  const { store, id, channel, count, opened } = params;
  const node = { ...z.looseObject({}).parse(opened.node), id: channel };
  const log = store.channel({ id, channel });
  const at = opened.at;

  await log.append({
    channel,
    type: 'opened',
    cursor: 's0',
    at,
    node,
    format: ITEM_CHANNEL_FORMAT,
  });

  for (let place = 1; place < count - 1; place += 1) {
    await log.append({ channel, type: 'updated', cursor: `s${String(place)}`, at, node });
  }

  await log.append({
    channel,
    type: 'closed',
    cursor: `s${String(count - 1)}`,
    at,
    state: 'completed',
    outcome: 'completed',
  });
}
