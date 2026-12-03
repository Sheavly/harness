import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { isAgent, mainLineageOf } from '../transcript/transcript.utils.js';
import type { ChannelTally } from './channel-tally.service.js';
import type { ChannelDamage, ChannelsSummary, NodeRow, TaskRow } from './replay.types.js';

/** The tree's node as a row of the node table: who it is, where it hangs and where it stands. */
function nodeRow(node: TreeView['nodes'][number]): NodeRow {
  return {
    id: node.id,
    kind: node.kind,
    ...(node.parent !== undefined && { parent: node.parent }),
    state: node.state,
    title: node.title,
    ...(isAgent(node) && node.lastOutcome !== undefined && { lastOutcome: node.lastOutcome }),
  };
}

/** The commands and services of the tree, as the old summary listed a stream's tasks. */
function taskRows(tree: TreeView): TaskRow[] {
  return tree.nodes.flatMap((node): TaskRow[] => {
    // Only a command and a service carry the command they run: the kind alone does not narrow an
    // extension's node away.
    if (!('command' in node)) return [];

    return [
      {
        id: node.id,
        command: node.command,
        status: node.state,
        ...(node.exitCode !== undefined && { exitCode: node.exitCode }),
      },
    ];
  });
}

/** How many entries of each `type` the channels hold together, in the order first seen. */
function kindsOf(reports: readonly { kinds: Record<string, number> }[]): Record<string, number> {
  const kinds: Record<string, number> = {};

  for (const report of reports) {
    for (const [type, count] of Object.entries(report.kinds)) {
      kinds[type] = (kinds[type] ?? 0) + count;
    }
  }

  return kinds;
}

/**
 * What a conversation stored as channels says about itself: the title `index` read, the entries
 * by `type` and by channel, the nodes and tasks as `tree` (folded from its channel) left them,
 * every cursor that did not follow, the damage to each file (`damages`: a cut-off last line, lines
 * that were not an entry), how the main agent's newest run stands and ended, and the usage the
 * usage channel last said. The main agent is an agent with no parent; a conversation that was
 * reopened has several, and the newest that has run says how the conversation's run stands.
 */
export function summarizeConversation(params: {
  tallies: readonly ChannelTally[];
  damages: readonly { channel: string; damage: ChannelDamage }[];
  tree: TreeView;
  index: Pick<ChannelsSummary, 'index' | 'title'>;
}): ChannelsSummary {
  const { tallies, damages, tree, index } = params;
  const channels = tallies.map((tally) => ({
    ...tally.report(),
    outOfOrder: damages.find((each) => each.channel === tally.channel)?.damage.outOfOrder ?? 0,
  }));
  // The newest main agent that has run: a reopen makes a new one, which has no run until a prompt.
  const main = mainLineageOf(tree)
    .toReversed()
    .map((id) => tallies.find(({ channel }) => channel === id))
    .find((tally) => tally !== undefined && tally.run !== 'none');
  const usage = tallies.find(({ channel }) => channel === 'usage')?.usage;

  return {
    source: 'channels',
    ...index,
    entries: channels.reduce((sum, { entries }) => sum + entries, 0),
    kinds: kindsOf(channels),
    channels,
    nodes: tree.nodes.map(nodeRow),
    tasks: taskRows(tree),
    gaps: tallies.flatMap((tally) => tally.gaps),
    truncatedLastLine: damages
      .filter(({ damage }) => damage.truncatedLastLine)
      .map((d) => d.channel),
    invalidLines: damages
      .filter(({ damage }) => damage.invalidLineCount > 0)
      .map(({ channel, damage }) => ({
        channel,
        lines: damage.invalidLines,
        count: damage.invalidLineCount,
      })),
    run: main?.run ?? 'none',
    ...(main?.outcome !== undefined && { outcome: main.outcome }),
    ...(usage !== undefined && { usage }),
  };
}
