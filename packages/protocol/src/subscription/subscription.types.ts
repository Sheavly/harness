import type { z } from 'zod';
import type { channelEntrySchema, channelNameSchema } from '../channel/channel.validator.js';
import type { TreeChannelEntry, TreeSnapshot } from '../tree/tree.types.js';
import type { UsageChannelEntry, UsageSnapshot } from '../usage/usage.types.js';
import type { ViewsChannelEntry, ViewsSnapshot } from '../views/views.types.js';
import type {
  channelEndFrameSchema,
  channelHeadFrameSchema,
  channelReplayedFrameSchema,
  liveFrameSchema,
  subscribeFrameSchema,
  subscribeRequestSchema,
} from './subscription.validator.js';
import type { attachedUiCapabilitiesSchema } from './ui-capabilities.validator.js';

/** The name of a channel: a node's id, or the name of one of the conversation's own channels. */
export type ChannelName = z.infer<typeof channelNameSchema>;

/**
 * A subscribe request: the channels to follow, where to start in each, the approvals claim and,
 * for a UI that follows the views channel, what it can draw and take.
 */
export type SubscribeRequest = z.infer<typeof subscribeRequestSchema>;

/**
 * What one attached UI says it can draw and take (`ui` on a subscribe request). The runtime's
 * derived `UiCapabilities` (`@sheavly/ui-runtime`) is the part of it a catalogue derives, its
 * components and surfaces; the app supplies the rest.
 */
export type AttachedUiCapabilities = z.infer<typeof attachedUiCapabilitiesSchema>;

/**
 * An entry as a subscription serves it: one of a node's channel (opened, an agent's updated,
 * closed) or of a channel of the conversation itself (the tree, usage, views).
 */
export type ServedEntry =
  z.infer<typeof channelEntrySchema> | TreeChannelEntry | UsageChannelEntry | ViewsChannelEntry;

/**
 * The view a channel of the conversation itself starts a subscriber from (`from: snapshot`): the
 * channel's state as it stands, with the cursor it covers up to. The tree's, usage's or views'.
 */
export type ConversationSnapshot = TreeSnapshot | UsageSnapshot | ViewsSnapshot;

/** Where a channel stood when a subscription at `now` opened. */
export type ChannelHeadFrame = z.infer<typeof channelHeadFrameSchema>;

/** Where the replay of one channel ended, and the cursor of the last entry it held. */
export type ChannelReplayedFrame = z.infer<typeof channelReplayedFrameSchema>;

/** One channel of a subscription ended, and why. */
export type ChannelEndFrame = z.infer<typeof channelEndFrameSchema>;

/** What an item says as it happens, with no cursor: an item started, or a message's text grew. */
export type LiveFrame = z.infer<typeof liveFrameSchema>;

/** One frame of a subscribe stream: an entry, a head, a replayed, an end, a snapshot, or a live frame. */
export type SubscribeFrame = z.infer<typeof subscribeFrameSchema>;
