import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import { ChannelUnreadableError } from '../../errors/migration.errors.js';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import { transformAgentChannel } from '../channel-transform.helper.js';
import { rewriteSpawnedAt } from '../migration.utils.js';
import type { AgentNotes, SpawnMaps, TaskNodeLookup } from './pre-channel-agent.types.js';
import { EarlierChannel } from './pre-channel-earlier.service.js';
import type { OrderStamper } from './pre-channel-order.service.js';
import { readSource } from './pre-channel-sources.helper.js';
import type { AgentPlan, PreChannelPlan, PreChannelSources } from './pre-channel.types.js';

/** What one agent's channel is built from. */
type AgentChannelParams = {
  node: AgentPlan;
  plan: PreChannelPlan;
  stream: PreChannelSources['stream'];
  nodeOf: TaskNodeLookup;
  notes: AgentNotes;
  maps: SpawnMaps;
  stamper: OrderStamper;
  mintItemId?: (() => ItemId) | undefined;
};

/**
 * The entries of the earlier form of one agent's channel, read from the stream. It stops at the
 * entry that closes the agent's life, so a channel whose agent ended early does not read the rest.
 */
async function* earlierEntries(params: {
  earlier: EarlierChannel;
  stream: PreChannelSources['stream'];
  channel: string;
}): AsyncGenerator<ChannelEntry> {
  const { earlier, stream, channel } = params;

  yield earlier.opened();

  for await (const entry of readSource({ open: stream, reason: 'stream_unreadable', channel })) {
    const { entries, finished } = earlier.hearAndMake(entry);

    yield* entries;

    if (finished) return;
  }

  yield earlier.closing();
}

/** The child's `opened` entry with its `spawnedAt` moved to the new cursor of its parent's channel. */
function movedToParent(params: {
  entry: ChannelEntry;
  node: AgentPlan;
  maps: SpawnMaps;
}): ChannelEntry {
  const { entry, node, maps } = params;

  if (node.parent === undefined) return entry;

  const map = maps.get(node.parent);
  const moved = map && rewriteSpawnedAt({ opened: entry, map });

  if (moved?.outcome !== 'rewritten') {
    throw new PreChannelError({ reason: 'spawn_unmapped', channel: node.id });
  }

  return moved.entry;
}

/**
 * One agent's channel in the item form, streamed: the stream's entries of its session become the
 * channel of the earlier form (`EarlierChannel`), which `transformAgentChannel` turns into items;
 * the child's `opened` entry names its parent's new cursor, and each entry is stamped from the
 * stream's `seq`. It leaves the old-to-new cursor map for the children that name this channel
 * (`maps`) once its entries are read to the end, so a parent's channel must be read before its
 * children's. Throws a `PreChannelError` for a channel that cannot be built.
 */
export async function* agentChannelEntries(
  params: AgentChannelParams,
): AsyncGenerator<ChannelEntry> {
  const { node, plan, stream, nodeOf, notes, maps, stamper, mintItemId } = params;
  const earlier = new EarlierChannel({ node, plan, nodeOf, notes });
  const transform = transformAgentChannel({
    channel: node.id,
    entries: earlierEntries({ earlier, stream, channel: node.id }),
    named: node.named,
    ...(mintItemId && { mintItemId }),
  });
  let yielded = 0;

  try {
    for await (const entry of transform.entries) {
      const placed = yielded === 0 ? movedToParent({ entry, node, maps }) : entry;

      yield stamper.stampAndAdvance({ entry: placed, seq: earlier.stampSeq(placed) });
      yielded += 1;
    }
  } catch (caughtError) {
    if (!(caughtError instanceof ChannelUnreadableError)) throw caughtError;

    throw new PreChannelError({
      reason: 'channel_unreadable',
      channel: node.id,
      cause: caughtError,
    });
  }

  const result = transform.result();

  if (!result.complete || result.written !== yielded) {
    throw new PreChannelError({ reason: 'channel_mismatch', channel: node.id });
  }

  maps.set(node.id, result.map);
  notes.noteDropped(result.dropped);
}
