import { treeSnapshotSchema, treeChannelEntrySchema } from '../tree/tree.validator.js';
import { applyTreeEntry } from '../tree/tree.utils.js';
import { usageChannelEntrySchema, usageSnapshotSchema } from '../usage/usage-channel.validator.js';
import { applyUsageEntry } from '../usage/usage.utils.js';
import { viewsChannelEntrySchema, viewsSnapshotSchema } from '../views/views-channel.validator.js';
import { applyViewEntry } from '../views/views.utils.js';
import type { ConversationChannelName, ConversationChannelParts } from './channel.types.js';
import {
  treeClosedSchema,
  treeOpenedSchema,
  usageClosedSchema,
  usageOpenedSchema,
  viewsClosedSchema,
  viewsOpenedSchema,
} from './channel.validator.js';

/**
 * What each channel of the conversation itself has, by its name: an `opened` and a `closed` entry,
 * the schema of its entries, the schema of its snapshot and the fold from its entries to a view.
 * `satisfies Record<ConversationChannelName, …>` makes a name added to `CONVERSATION_CHANNEL_NAMES`
 * fail the type check here until all of it is written, and `conversationEntrySchema` reads its
 * schemas from here, so a channel is never served without them. A test derived from the names
 * (`conversation-channel-parts.test.ts`) holds each part to its channel. What this does not say
 * is that a client uses the fold, or that a host writes both boundary entries: those are theirs.
 * A function and not a constant, since a validator file keeps no literal constants.
 */
export function conversationChannelTable() {
  return {
    tree: {
      opened: treeOpenedSchema,
      closed: treeClosedSchema,
      entry: treeChannelEntrySchema,
      snapshot: treeSnapshotSchema,
      fold: applyTreeEntry,
    },
    usage: {
      opened: usageOpenedSchema,
      closed: usageClosedSchema,
      entry: usageChannelEntrySchema,
      snapshot: usageSnapshotSchema,
      fold: applyUsageEntry,
    },
    views: {
      opened: viewsOpenedSchema,
      closed: viewsClosedSchema,
      entry: viewsChannelEntrySchema,
      snapshot: viewsSnapshotSchema,
      fold: applyViewEntry,
    },
  } satisfies Record<ConversationChannelName, ConversationChannelParts>;
}
