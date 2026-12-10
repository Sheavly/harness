import { outputReferenceLines } from '@sheavly/core/output/output.utils';
import { escapedLine, escapeTags, fenceDashes } from '@sheavly/core/text/text.utils';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { NodeDetail, NodeSummary } from '@sheavly/runtime/nodes/node-reader.types';
import type { NodeKind, NodeRecord } from '@sheavly/runtime/nodes/nodes.types';
import { isExtensionNodeKind } from '@sheavly/runtime/nodes/nodes.utils';
import {
  MAX_FIELD_CHARS,
  MAX_INSPECT_OUTPUT_CHARS,
  MAX_INSPECT_REPORT_CHARS,
  MAX_LISTED_REPORT_CHARS,
} from './nodes.constants.js';

/** `text` as a node kind, or none: `agent`, `command`, `service` or an extension's `<extension>.<name>`. */
export function nodeKindOf(text: string): NodeKind | undefined {
  if (text === 'agent' || text === 'command' || text === 'service') return text;

  return isExtensionNodeKind(text) ? text : undefined;
}

/** A span of time as the model reads it: `45s`, `3m`, `2h`, `4d`. Never negative. */
function ageOf(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));

  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);

  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** The first `max` characters of `text`, never ending in half of a surrogate pair. */
function headOf(params: { text: string; max: number }): string {
  const cut = params.text.slice(0, params.max);

  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The last `max` characters of `text`, never starting with half of a surrogate pair. */
function endOf(params: { text: string; max: number }): string {
  const cut = params.text.slice(-params.max);

  return /^[\uDC00-\uDFFF]/.test(cut) ? cut.slice(1) : cut;
}

/** `text` as one line of at most `max` characters, the cut marked, written by a node and so escaped. */
export function lineOf(params: { text: string; max?: number }): string {
  const { text, max = MAX_FIELD_CHARS } = params;
  const line = escapedLine(text);

  return line.length > max ? `${headOf({ text: line, max: max - 1 })}…` : line;
}

/**
 * A body a node wrote (a report, the end of its output), between two lines of dashes longer than
 * any run in it, so nothing in it can end the block early and pass a line of its own, a forged
 * `[node …]` header or a `#` heading, off as the tool's. Its tags are swapped as well.
 */
export function fenced(params: { label: string; body: string }): string {
  const { label, body } = params;
  const text = escapeTags(body);
  const dashes = fenceDashes(text);

  return `${dashes} ${label} ${dashes}\n${text}\n${dashes} end of ${label} ${dashes}`;
}

/** The first line of a report, as a line the listing may carry; none for a blank report. */
export function firstReportLine(report: string): string | undefined {
  const first = report.split('\n').find((line) => line.trim() !== '');

  return first === undefined ? undefined : lineOf({ text: first, max: MAX_LISTED_REPORT_CHARS });
}

/** How long a node has been in the state it is in, as the listing says it. */
function stateOf(params: { each: NodeSummary; now: number }): string {
  const { each, now } = params;
  const { node } = each;

  if (node.state === 'running') return 'running';

  if (node.state === 'idle') return `idle ${ageOf(now - each.activeAt)}`;

  return `${node.state} ${ageOf(now - (node.endedAt ?? each.activeAt))} ago`;
}

/** One node of the listing, indented by how far below the caller it is. */
function nodeLine(params: {
  each: NodeSummary;
  now: number;
  lastReport?: string | undefined;
}): string {
  const { each, now, lastReport } = params;
  const { node } = each;
  const parts = [
    node.id,
    lineOf({ text: node.kind }),
    stateOf({ each, now }),
    `started ${ageOf(now - node.startedAt)} ago`,
    lineOf({ text: node.title }),
  ];

  if (node.status) parts.push(`status: ${lineOf({ text: node.status })}`);

  if (lastReport) parts.push(`last report: ${lastReport}`);

  return `${'  '.repeat(Math.max(0, each.depth - 1))}${parts.join(' · ')}`;
}

/**
 * The listing: how many nodes there are, one line for each of the first `shown`, and a marker
 * with the count of the rest, so a cut is never silent. `reports` holds the first line of the
 * last report of a node that has one.
 */
export function formatNodeList(params: {
  found: NodeSummary[];
  shown: number;
  now: number;
  reports: ReadonlyMap<NodeId, string>;
}): string {
  const { found, shown, now, reports } = params;

  if (found.length === 0) return 'No nodes below you match.';

  const lines = found
    .slice(0, shown)
    .map((each) => nodeLine({ each, now, lastReport: reports.get(each.node.id) }));
  const left = found.length - lines.length;
  const more =
    left > 0
      ? [`+${left} more not shown: narrow with depth, kind, state or active_within_minutes`]
      : [];

  return [`Nodes below you: ${found.length}`, ...lines, ...more].join('\n');
}

/** The end of `output` that fits `chars`, marked as cut. */
function tailOf(params: { output: string; chars: number }): string {
  const { output, chars } = params;

  return output.length > chars ? `[…]\n${endOf({ text: output, max: chars })}` : output;
}

/** The node's own fields, each an escaped line: all of them were written by a model, a tool or an extension. */
function nodeFacts(params: { node: NodeRecord; now: number }): string[] {
  const { node, now } = params;
  const model = node.modelId
    ? `model: ${lineOf({ text: node.modelId })}${node.effort ? ` (${node.effort})` : ''}`
    : undefined;
  const times = node.endedAt
    ? `started ${ageOf(now - node.startedAt)} ago, ended ${ageOf(now - node.endedAt)} ago`
    : `started ${ageOf(now - node.startedAt)} ago`;

  return [
    `[node ${node.id} · ${lineOf({ text: node.kind })} · ${node.state}] ${lineOf({ text: node.title })}`,
    times,
    node.parent ? `started by node ${node.parent}` : undefined,
    model,
    node.lastOutcome ? `last outcome: ${lineOf({ text: node.lastOutcome })}` : undefined,
    node.status ? `status: ${lineOf({ text: node.status })}` : undefined,
    node.body?.text ? `text: ${lineOf({ text: node.body.text })}` : undefined,
  ].filter((line): line is string => line !== undefined);
}

/** The task that runs a node: its header, command and error as lines, then its report and output as bodies. */
function taskFacts(detail: NodeDetail): string[] {
  const { task, report } = detail;

  if (!task) return [];

  const header = [
    task.status,
    task.exitCode === undefined ? '' : `exit code ${task.exitCode ?? 'unknown'}`,
  ];
  const preview = tailOf({ output: task.output, chars: MAX_INSPECT_OUTPUT_CHARS });
  const shownReport =
    report === undefined ? undefined : headOf({ text: report, max: MAX_INSPECT_REPORT_CHARS });
  // Counted from what is shown, which may be a character short of the cap to keep a pair whole.
  const notShown =
    report === undefined || shownReport === undefined ? 0 : report.length - shownReport.length;

  return [
    `task ${task.id} · ${header.filter(Boolean).join(' · ')} · $ ${lineOf({ text: task.command })}`,
    task.error === undefined ? '' : `error: ${lineOf({ text: task.error })}`,
    // The report and the output are bodies whose line breaks are content, so each is fenced.
    shownReport === undefined ? '' : fenced({ label: 'report', body: shownReport }),
    notShown > 0 ? `[report cut: ${notShown} more characters]` : '',
    report === undefined && preview ? fenced({ label: 'output', body: preview }) : '',
    ...outputReferenceLines({ log: task.outputLog, shown: preview }),
  ];
}

/** One node in detail, bounded: what it is, the task behind it, its report and the end of its output. */
export function formatNodeDetail(params: { detail: NodeDetail; now: number }): string {
  const { detail, now } = params;

  return [...nodeFacts({ node: detail.node, now }), ...taskFacts(detail)]
    .filter((line) => line !== '')
    .join('\n');
}
