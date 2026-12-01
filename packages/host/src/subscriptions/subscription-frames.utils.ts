import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import {
  END_EVENT,
  HEAD_EVENT,
  LIVE_EVENT,
  REPLAYED_EVENT,
} from '@sheavly/protocol/subscription/subscription.constants';
import { conversationEntrySchema } from '@sheavly/protocol/subscription/subscription.utils';
import type {
  ChannelEndFrame,
  ChannelHeadFrame,
  ChannelName,
  ChannelReplayedFrame,
  LiveFrame,
  ServedEntry,
  SubscribeFrame,
} from '@sheavly/protocol/subscription/subscription.types';
import { liveFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';

/**
 * A stored entry as the wire serves it, checked against the contract once, here: undefined for one
 * that is not what the contract says an entry is (a damaged or older file), which ends its channel
 * as failed rather than sending a frame no client could read.
 */
export function entryFrame(entry: ChannelEntry): ServedEntry | undefined {
  const parsed = isConversationChannel(entry.channel)
    ? conversationEntrySchema(entry.channel).safeParse(entry)
    : channelEntrySchema.safeParse(entry);

  return parsed.success ? parsed.data : undefined;
}

/**
 * What an item of `channel` says as it happens, as the wire serves it: checked against the
 * contract once, here. Undefined for an event a live frame cannot hold (a completed item, which is
 * stored, never sent live, or one that breaks a bound), which ends its channel as failed rather
 * than sending a frame no client could read.
 */
export function liveFrame(params: {
  channel: ChannelName;
  event: ItemEvent;
}): LiveFrame | undefined {
  const parsed = liveFrameSchema.safeParse({
    type: LIVE_EVENT,
    channel: params.channel,
    event: params.event,
  });

  return parsed.success ? parsed.data : undefined;
}

/** Where `channel` stood when a subscription at `now` opened. */
export function headFrame(params: { channel: ChannelName; cursor: string }): ChannelHeadFrame {
  return { type: HEAD_EVENT, channel: params.channel, cursor: params.cursor };
}

/** The replay of `channel` ended at `cursor`, the last entry it held; none when it held none. */
export function replayedFrame(params: {
  channel: ChannelName;
  cursor: string | undefined;
}): ChannelReplayedFrame {
  const { channel, cursor } = params;

  return { type: REPLAYED_EVENT, channel, ...(cursor !== undefined && { cursor }) };
}

/** `channel` ended for this subscription, with the last cursor it was sent, when it was sent one. */
export function endFrame(params: {
  channel: ChannelName;
  reason: ChannelEndFrame['reason'];
  cursor: string | undefined;
}): ChannelEndFrame {
  const { channel, reason, cursor } = params;

  return { type: END_EVENT, channel, reason, ...(cursor !== undefined && { cursor }) };
}

/**
 * What a frame counts against the conversation's held bytes: the JSON of an entry, of a snapshot
 * or of a live frame. The control frames count nothing, so an `end` can always be queued
 * however much is held.
 */
export function bytesOfFrame(frame: SubscribeFrame): number {
  const control =
    frame.type === HEAD_EVENT || frame.type === REPLAYED_EVENT || frame.type === END_EVENT;

  return control ? 0 : JSON.stringify(frame).length;
}

/**
 * The cursor a frame carries: an entry's, a head's, a replayed marker's or an end's when it has
 * one. A live frame has none. The marker's cursor is the last replayed entry's and is deliberately
 * read as a resume cursor, so a change to what the marker's cursor means must change this too.
 */
export const cursorOfFrame = (frame: SubscribeFrame): string | undefined =>
  'cursor' in frame ? frame.cursor : undefined;
