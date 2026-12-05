import type { NewChannel } from '@sheavly/core/store/store.types';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import { agentChannelEntries } from './pre-channel-agent.helper.js';
import type { SpawnMaps, TaskNodeLookup } from './pre-channel-agent.types.js';
import { taskNodeLookupOf } from './pre-channel-lookup.utils.js';
import { OrderStamper } from './pre-channel-order.service.js';
import { planPreChannel } from './pre-channel-plan.helper.js';
import { PreChannelReporter } from './pre-channel-reporter.service.js';
import type { PreChannelSet } from './pre-channel-report.types.js';
import { treeChannelEntries } from './pre-channel-tree.helper.js';
import { brokenPlanOf } from './pre-channel-verify.utils.js';
import { workChannelEntries } from './pre-channel-work.helper.js';
import type { NodePlan, PreChannelPlan, PreChannelSources } from './pre-channel.types.js';

/**
 * Builds, from a conversation stored before the channel layout, the channels the layout has, for
 * `ConversationStore.createChannels`: the tree, then a channel for each node (each life of a
 * session, each command and each service), a parent before the children it spawned. It is pure: it
 * reads the stream and the history through the factories it is given and writes nothing, so a
 * conversation's own files are never touched.
 *
 * `build` makes a first pass over the stream (and the history, when a prompt's text is not in the
 * stream) that holds only what the channels need: a node for each session, command and service and a
 * few numbers for each run, never an entry. Each channel's entries are then made when the store reads
 * them, one at a time, by reading the stream again for the channels that need it (the tree, when the
 * stream holds queue entries, and each agent's), so the stream is read once for the plan and once
 * for each of those channels, and nothing holds more than the entries in flight. Memory follows the
 * number of nodes and runs and the texts of the prompts runs use (the stream's own size bounds
 * even that); the time is the size of the stream times the passes.
 *
 * Every entry is stamped with the conversation's write order from the stream's `seq`
 * (`OrderStamper`), so a replay across the channels is the order the stream had. An agent's channel is
 * in the item form: what the releases before it wrote is built from the stream and handed to
 * `transformAgentChannel` (the transform that migrates a stored channel), with a child's `spawnedAt`
 * moved to the new cursor of the parent's spawning item.
 *
 * The channels must be read in the order given, one after the other, each to its end, as
 * `createChannels` does. A channel that is not what it must be ends with a `PreChannelError` and the
 * report says why; the last channel to end checks the whole, so a failure leaves the store nothing to
 * commit.
 */
export class PreChannelBuilder {
  readonly #plan: PreChannelPlan;
  readonly #sources: PreChannelSources;
  readonly #reporter: PreChannelReporter;
  readonly #maps: SpawnMaps = new Map();
  readonly #nodeOf: TaskNodeLookup;

  constructor(params: {
    plan: PreChannelPlan;
    sources: PreChannelSources;
    reporter: PreChannelReporter;
  }) {
    this.#plan = params.plan;
    this.#sources = params.sources;
    this.#reporter = params.reporter;
    this.#nodeOf = taskNodeLookupOf(params.plan);
  }

  /**
   * The channels of the conversation and a report of what was found. Reads the stream (and the
   * history) once to plan, and rejects with a `PreChannelError` when a source cannot be read or the
   * plan cannot be built from; the entries of the channels are read later.
   */
  static async build(sources: PreChannelSources): Promise<PreChannelSet> {
    const { plan, problems, skippedByType } = await planPreChannel(sources);
    const broken = brokenPlanOf(plan);

    if (broken) throw new PreChannelError({ reason: broken });

    const reporter = new PreChannelReporter({ plan, found: problems, skippedByType });
    const builder = new PreChannelBuilder({ plan, sources, reporter });

    return { channels: builder.#channels(), report: () => reporter.view() };
  }

  #channels(): NewChannel[] {
    const { nodes, lanes } = this.#plan;
    const tree: NewChannel = {
      channel: TREE_CHANNEL_NAME,
      entries: this.#reporter.watchChannel({
        channel: TREE_CHANNEL_NAME,
        kind: 'tree',
        entries: treeChannelEntries({
          plan: this.#plan,
          stream: this.#sources.stream,
          stamper: new OrderStamper({ lane: 0, lanes }),
        }),
        expected: 1 + nodes.length * 2 + this.#plan.queueEntries + this.#plan.releases.length,
        last: nodes.length === 0,
      }),
    };

    return [
      tree,
      ...nodes.map((node, index) => ({
        channel: node.id,
        entries: this.#nodeChannel({ node, last: index === nodes.length - 1 }),
      })),
    ];
  }

  #nodeChannel(params: { node: NodePlan; last: boolean }) {
    const { node, last } = params;
    const stamper = new OrderStamper({ lane: node.lane, lanes: this.#plan.lanes });
    const { mintItemId } = this.#sources;
    const watched = (
      kind: string,
      entries: Parameters<PreChannelReporter['watchChannel']>[0]['entries'],
    ) =>
      this.#reporter.watchChannel({
        channel: node.id,
        kind,
        entries,
        ...(node.shape === 'work' && { expected: 2 }),
        last,
      });

    if (node.shape === 'work') {
      return watched(node.closed.kind, workChannelEntries({ node, maps: this.#maps, stamper }));
    }

    return watched(
      'agent',
      agentChannelEntries({
        node,
        plan: this.#plan,
        stream: this.#sources.stream,
        nodeOf: this.#nodeOf,
        notes: this.#reporter,
        maps: this.#maps,
        stamper,
        mintItemId,
      }),
    );
  }
}
