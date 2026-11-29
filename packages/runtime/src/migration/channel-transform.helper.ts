import { randomUUID } from 'node:crypto';
import { itemIdSchema } from '@sheavly/protocol/item/item.validator';
import { ChannelTransformer } from './channel-transformer.service.js';
import type { ChannelTransform, TransformParams } from './migration.types.js';

/**
 * Transforms the entries of one agent channel of the earlier form (events) into the entries of the
 * item form, as a stream, with no I/O: `entries` is read once, one entry at a time, and the new log
 * is yielded with new cursors (`s0`, `s1`, … with no gap), `opened` first with its `format`.
 * `named` are the old cursors the channel's children name as `spawnedAt`; `result().map` holds
 * those and no other.
 *
 * `result()` is complete (`complete`) only after `entries` was consumed to its end. A log that
 * cannot be read ends `entries` with a `ChannelUnreadableError` (after the entries before it were
 * yielded) and `result().unreadable` says why: the caller discards what it wrote and leaves the
 * channel as it was. Read the entries to the end before using the map.
 */
export function transformAgentChannel(params: TransformParams): ChannelTransform {
  const { channel, entries, named, mintItemId = () => itemIdSchema.parse(randomUUID()) } = params;
  const transformer = new ChannelTransformer({ channel, named, mintItemId });

  return { entries: transformer.entries(entries), result: () => transformer.result() };
}
