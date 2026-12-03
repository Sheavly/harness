import { MAX_NODE_TITLE_CHARS } from '@sheavly/protocol/node/node.constants';
import { commandLine, modelLine } from '../render/render.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { damageLines } from './channel-damage.utils.js';
import type { ChannelReport, ChannelsSummary, NodeRow, TaskRow } from './replay.types.js';

/** A node as one row: its id, where it hangs, its kind, where it stands and its title (escaped). */
function nodeLine(node: NodeRow): string {
  const parent = node.parent === undefined ? '' : ` (of ${plainTerminalText(node.parent)})`;
  const outcome = node.lastOutcome === undefined ? '' : ` · ${node.lastOutcome}`;

  return `  ${plainTerminalText(node.id)}  ${plainTerminalText(node.kind)}${parent}  ${node.state}${outcome}  ${modelLine({ text: node.title, max: MAX_NODE_TITLE_CHARS })}`;
}

function taskLine(task: TaskRow): string {
  const exit = task.exitCode === undefined ? '' : ` · exit ${task.exitCode ?? '?'}`;

  return `  ${plainTerminalText(task.id)}  ${task.status}${exit}  ${commandLine(task.command)}`;
}

function channelLine(report: ChannelReport): string {
  const range =
    report.firstCursor === undefined ? '' : ` · ${report.firstCursor}–${report.lastCursor ?? ''}`;

  return `  ${plainTerminalText(report.channel).padEnd(10)} ${String(report.entries).padStart(7)} entries${range}${report.closed ? ' · closed' : ''}`;
}

/** The usage line: what the model calls used and cost, as the usage channel last totalled them. */
function usageLine(usage: NonNullable<ChannelsSummary['usage']>): string {
  const cost = `${usage.incomplete ? 'at least ' : ''}$${usage.estimatedCostUsd.toFixed(4)}`;

  return `  ${String(usage.calls)} model calls · ${String(usage.inputTokens)} input and ${String(usage.outputTokens)} output tokens · ${cost} (estimated)`;
}

/** What is wrong with the conversation, one line each; empty when nothing is. */
function findingsOf(summary: ChannelsSummary): string[] {
  const findings: string[] = [];
  const channels = summary.channels.map(({ channel }) => channel);

  if (!channels.includes('tree')) {
    findings.push('no tree channel: the nodes and the main agent are not known');
  }

  if (summary.index === 'missing') findings.push('index.json is not there: the title is not known');

  if (summary.index === 'unreadable') {
    findings.push('index.json holds no conversation title: the title is not known');
  }

  if (summary.index === 'too large') {
    findings.push('index.json is larger than replay reads (1 MiB): the title is not known');
  }

  for (const report of summary.channels) {
    const opening = report.firstCursor === 's0' || report.firstCursor === 'b0';

    if (report.firstCursor !== undefined && !opening) {
      findings.push(
        `channels/${report.channel}.jsonl starts at ${report.firstCursor}, not at its opening: earlier entries are missing`,
      );
    }
  }

  for (const gap of summary.gaps) {
    findings.push(
      `channels/${gap.channel}.jsonl: the cursor ${gap.next} follows ${gap.after}, which a channel never does: an entry is missing, or the file was changed`,
    );
  }

  if (summary.run === 'open') {
    findings.push(
      "the main agent's newest run has no end: a run started and no `done` or `run_failed` came after it (it was cut off, or is still going)",
    );
  }

  for (const channel of channels) {
    findings.push(...damageLines({ channel, damage: damageOf({ summary, channel }) }));
  }

  return findings.map((finding) => plainTerminalText(finding));
}

/** What the summary says of the damage to `channel`'s file, in the form `damageLines` reads. */
function damageOf(params: { summary: ChannelsSummary; channel: string }) {
  const { summary, channel } = params;
  const invalid = summary.invalidLines.find((each) => each.channel === channel);

  return {
    truncatedLastLine: summary.truncatedLastLine.includes(channel),
    invalidLines: invalid?.lines ?? [],
    invalidLineCount: invalid?.count ?? 0,
    outOfOrder: summary.channels.find((each) => each.channel === channel)?.outOfOrder ?? 0,
  };
}

/** The summary as text for a person, ending with what is wrong or `none`. */
export function describeChannelsSummary(summary: ChannelsSummary): string {
  const title =
    summary.title === undefined ? '(no title)' : modelLine({ text: summary.title, max: 200 });
  const ending =
    summary.run === 'none'
      ? 'no run'
      : `the main agent's newest run ${summary.run === 'open' ? 'has no end' : `ended ${summary.outcome ?? ''}`.trimEnd()}`;
  const lines = [
    title,
    `${String(summary.entries)} entries in ${String(summary.channels.length)} channels from a conversation stored as channels; ${ending}`,
    '',
    'Entries per type:',
    ...Object.entries(summary.kinds).map(
      ([type, count]) => `  ${plainTerminalText(type).padEnd(32)} ${String(count)}`,
    ),
    '',
    'Channels:',
    ...summary.channels.map(channelLine),
    '',
    'Nodes:',
    ...summary.nodes.map(nodeLine),
    '',
    'Tasks:',
    ...summary.tasks.map(taskLine),
    '',
    'Usage:',
    ...(summary.usage === undefined ? ['  none counted'] : [usageLine(summary.usage)]),
    '',
    ...findingsSection(summary),
  ];

  return `${lines.join('\n')}\n`;
}

/** The closing section: what `findingsOf` found, one marked line each, or that it found none. */
function findingsSection(summary: ChannelsSummary): string[] {
  const found = findingsOf(summary).map((finding) => `  ✗ ${finding}`);

  return ['Findings:', ...(found.length > 0 ? found : ['  none'])];
}
