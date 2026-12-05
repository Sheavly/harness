import type { RestoreComparison } from '@sheavly/host/conversations/restore-compare.types';
import type { RestoreReport } from './restore-compare.types.js';

/** The report of a comparison: counts and field names only, with how much each restore read. */
export function reportOf(params: {
  comparison: RestoreComparison;
  withoutSessionIds: number;
  streamBytesRead: number;
  channelBytesRead: number;
}): RestoreReport {
  const { comparison, ...rest } = params;

  return { result: comparison.equal ? 'equal' : 'different', ...comparison, ...rest };
}

/** The report as the lines the tool prints: nothing a conversation says is in them. */
export function reportLines(report: RestoreReport): string[] {
  return [
    report.result,
    ...(report.differing.length > 0 ? [`differing fields: ${report.differing.join(', ')}`] : []),
    ...Object.entries(report.counts).map(([field, count]) => `${field}: ${String(count)}`),
    `agent nodes without a session id (restored as lost): ${String(report.withoutSessionIds)}`,
    `stream bytes read: ${String(report.streamBytesRead)}`,
    `channel bytes read: ${String(report.channelBytesRead)}`,
  ];
}
