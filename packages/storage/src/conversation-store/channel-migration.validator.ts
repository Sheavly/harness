import { z } from 'zod';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { MAX_MARKER_CHANNELS } from './conversation-store.constants.js';

/**
 * What a migration of a conversation's channels leaves in its folder while it runs
 * (`channels.migrating.json`): the channels it replaces, by name and nothing else (a log is
 * private and is never copied into it). A conversation that has it was cut short, and the
 * replacement is run again for exactly these channels. Only agent channels are replaced, so the
 * names are node ids (never `tree` or `usage`), each once, and no more than `MAX_MARKER_CHANNELS`.
 */
export const channelMigrationMarkerSchema = z.object({
  version: z.literal(1),
  channels: z
    .array(nodeIdSchema)
    .min(1)
    .max(MAX_MARKER_CHANNELS)
    .refine((names) => new Set(names).size === names.length, 'a channel is named twice'),
});
