import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { agentChannelEntries } from '../migration/pre-channel/pre-channel-agent.helper.js';
import type { AgentNotes, SpawnMaps } from '../migration/pre-channel/pre-channel-agent.types.js';
import { taskNodeLookupOf } from '../migration/pre-channel/pre-channel-lookup.utils.js';
import { OrderStamper } from '../migration/pre-channel/pre-channel-order.service.js';
import { planPreChannel } from '../migration/pre-channel/pre-channel-plan.helper.js';
import type {
  AgentPlan,
  PreChannelPlan,
  PreChannelSources,
} from '../migration/pre-channel/pre-channel.types.js';

/** What was told while the agents' channels were built. */
type CollectedNotes = AgentNotes & { problems: string[]; dropped: number };

/** Notes that keep what the agents' channels tell. */
function collectedNotes(): CollectedNotes {
  const notes: CollectedNotes = {
    problems: [],
    dropped: 0,
    noteProblem: ({ kind }) => {
      notes.problems.push(kind);
    },
    noteDropped: (dropped) => {
      notes.dropped += Object.values(dropped).reduce((sum, count) => sum + count, 0);
    },
  };

  return notes;
}

/** Test-only: the plan's agents, in order. */
export const agentsOf = (plan: PreChannelPlan): AgentPlan[] =>
  plan.nodes.flatMap((node) => (node.shape === 'agent' ? [node] : []));

/** Test-only: the entries of agent `node` of `plan`, built from `sources` with `maps` of the parents read. */
export function agentEntries(params: {
  sources: PreChannelSources;
  plan: PreChannelPlan;
  node: AgentPlan;
  maps: SpawnMaps;
  notes?: AgentNotes;
}): AsyncGenerator<ChannelEntry> {
  const { sources, plan, node, maps, notes = collectedNotes() } = params;

  return agentChannelEntries({
    node,
    plan,
    stream: sources.stream,
    nodeOf: taskNodeLookupOf(plan),
    notes,
    maps,
    stamper: new OrderStamper({ lane: node.lane, lanes: plan.lanes }),
    mintItemId: sources.mintItemId,
  });
}

/**
 * Test-only: the agent channels of `sources`, each read to its end in the order of the plan, so a
 * parent's is read before its children's, as the store reads a set: by node id.
 */
export async function agentChannels(sources: PreChannelSources): Promise<{
  plan: PreChannelPlan;
  read: Map<string, ChannelEntry[]>;
  notes: { problems: string[]; dropped: number };
}> {
  const { plan } = await planPreChannel(sources);
  const maps: SpawnMaps = new Map();
  const notes = collectedNotes();
  const read = new Map<string, ChannelEntry[]>();

  for (const node of agentsOf(plan)) {
    const list: ChannelEntry[] = [];

    for await (const entry of agentEntries({ sources, plan, node, maps, notes })) list.push(entry);

    read.set(node.id, list);
  }

  return { plan, read, notes };
}
