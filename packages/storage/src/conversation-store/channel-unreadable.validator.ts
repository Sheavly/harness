import { z } from 'zod';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { MAX_FAILURE_REASON_CHARS, MAX_MARKER_CHANNELS } from './conversation-store.constants.js';

const statsSchema = z
  .array(
    z.object({
      channel: nodeIdSchema,
      size: z.number().int().nonnegative(),
      mtimeMs: z.number().nonnegative(),
    }),
  )
  .max(MAX_MARKER_CHANNELS)
  .refine(
    (stats) => new Set(stats.map(({ channel }) => channel)).size === stats.length,
    'a channel is named twice',
  );

/**
 * What a migration of a conversation's channels remembers (`channels.unreadable.json`): the agent
 * channels it could not read with the stat each had, and, when the whole migration failed, the
 * reason (a code or a name, never a message) and the stats of the channels at that moment. Names
 * are node ids, each once, and no more than `MAX_MARKER_CHANNELS`. `revision` is the writer's
 * opaque number, kept as given; a file without it is not valid and is as good as none. Nothing
 * stored is in it.
 */
export const channelUnreadableSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().min(0),
  channels: statsSchema,
  failure: z
    .object({ reason: z.string().min(1).max(MAX_FAILURE_REASON_CHARS), sizes: statsSchema })
    .optional(),
});
