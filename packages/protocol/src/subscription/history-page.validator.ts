import { z } from 'zod';
import { channelEntrySchema, channelNameSchema } from '../channel/channel.validator.js';
import { sequenceCursorSchema } from '../channel/cursor.validator.js';
import { treeChannelEntrySchema } from '../tree/tree.validator.js';
import { usageChannelEntrySchema } from '../usage/usage-channel.validator.js';
import { viewsChannelEntrySchema } from '../views/views-channel.validator.js';
import { MAX_TAIL } from './subscription.constants.js';

/**
 * `QUERY /conversations/:id/history`: the page of `limit` entries that come just before `before` on
 * `channel`, a node's channel or one of the conversation's own (the tree, usage, views), which
 * number their entries. `before` is the cursor of an entry the client already holds (the first of
 * its replay), so the page ends where that begins. `limit` is at most `MAX_TAIL`, as a tail is.
 * Whether the channel is one that can be paged (a command's output counts bytes and cannot), and
 * whether `before` is the cursor of one of its entries, only the server can tell.
 */
export const historyPageQuerySchema = z.object({
  channel: channelNameSchema,
  before: sequenceCursorSchema,
  limit: z.int().min(1).max(MAX_TAIL),
});

/**
 * A page of earlier entries, in the order the channel holds them (oldest first): the `limit`
 * entries before the cursor asked for, or fewer when the channel begins sooner (none when `before`
 * is its first entry). The entry before the first of a page is the one the next page asks for.
 */
export const historyPageSchema = z.object({
  entries: z
    .array(
      z.union([
        channelEntrySchema,
        treeChannelEntrySchema,
        usageChannelEntrySchema,
        viewsChannelEntrySchema,
      ]),
    )
    .max(MAX_TAIL),
});
