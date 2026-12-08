import { z } from 'zod';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';

/**
 * An entry that opens an agent channel, whether or not the rest of it can be read: a channel whose
 * first entry is this and does not fit `openedAgentSchema` is an agent channel the tree cannot use,
 * which is counted. A command's or a service's channel opens another kind of node and is not.
 */
export const agentOpeningSchema = z.looseObject({
  type: z.literal('opened'),
  node: z.looseObject({ kind: z.literal('agent') }),
});

/**
 * What the tree of an existing channel set reads of an agent channel's first entry, in either form
 * of the channel: the time it was opened and the node's start, its parent and the call that spawned
 * it. Loose, since the entry keeps fields this does not look at.
 */
export const openedAgentSchema = z.looseObject({
  type: z.literal('opened'),
  at: z.number(),
  node: z.looseObject({
    kind: z.literal('agent'),
    startedAt: z.number(),
    parent: nodeIdSchema.exactOptional(),
    spawnedBy: z.string().exactOptional(),
  }),
});
