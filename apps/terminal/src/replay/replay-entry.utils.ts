import {
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
} from '@sheavly/protocol/node/node.constants';
import type { TreeChannelEntry } from '@sheavly/protocol/tree/tree.types';
import type { UsageChannelEntry } from '@sheavly/protocol/usage/usage.types';
import type { ViewsChannelEntry } from '@sheavly/protocol/views/views.types';
import type { ReplayEntry } from './replay.types.js';

/** Whether `entry` is of the tree channel, which the tree is folded from. */
export const isTreeEntry = (entry: ReplayEntry): entry is TreeChannelEntry =>
  entry.channel === TREE_CHANNEL_NAME;

/** Whether `entry` is of the usage channel, which has no item to draw. */
export const isUsageEntry = (entry: ReplayEntry): entry is UsageChannelEntry =>
  entry.channel === USAGE_CHANNEL_NAME;

/** Whether `entry` is of the views channel, which a replay draws as views and not as items. */
export const isViewsEntry = (entry: ReplayEntry): entry is ViewsChannelEntry =>
  entry.channel === VIEWS_CHANNEL_NAME;
