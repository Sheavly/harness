import type { CensusCounts } from './format-census.types.js';

function idsLine(params: { label: string; ids: readonly string[]; total: number }): string {
  const { label, ids, total } = params;

  return total === 0
    ? `${label}: none`
    : `${label} (${String(ids.length)} of ${String(total)}): ${ids.join(' ')}`;
}

function unreadableLines(counts: CensusCounts): string[] {
  if (counts.unreadable === 0) return ['unreadable folders (read as no other count): 0'];

  const codes = counts.unreadableCodes.map(({ code, count }) => `${code} ${String(count)}`);

  return [
    `unreadable folders (a link, a special file or an entry that cannot be read: counted apart, never followed): ${String(counts.unreadable)} (${codes.join(', ')})`,
    idsLine({
      label: 'unreadable conversation ids',
      ids: counts.unreadableIds,
      total: counts.unreadable,
    }),
  ];
}

/** The counts as the lines the tool prints: numbers and step names, never a path or what a conversation says. */
export function reportLines(counts: CensusCounts): string[] {
  const { latest } = counts;

  return [
    `Format census: ${String(counts.conversations)} conversations in ${String(counts.conversationsFolders)} conversation folders (this code reads format ${String(latest)}; ${String(counts.notFolders)} entries that are not conversation folders skipped)`,
    'per version (stamped: the version file says it; inferred: no version file, the detector judged it):',
    ...counts.versions.map(
      ({ version, stamped, inferred }) =>
        `  format ${String(version)}: stamped ${String(stamped)}, inferred ${String(inferred)}`,
    ),
    `current (format ${String(latest)}): ${String(counts.current)}`,
    `below current: ${String(counts.below)}`,
    `  stuck (a step that is not optional would stop the chain: the conversation is refused): ${String(counts.stuck)}`,
    ...counts.stuckBefore.map(
      ({ step, count }) => `    stuck before step "${step}": ${String(count)}`,
    ),
    `    of them a check that threw: ${String(counts.checkFailed)}`,
    `  an optional step with nothing to read or a check that threw (opened at its version, not refused): ${String(counts.optionalSkipped)}`,
    `  pending (no step's check stops the chain; it runs at the next access): ${String(counts.pending)}`,
    `    of them with a step after one still to run that could not be asked: ${String(counts.unjudged)}`,
    `newer than this code (refused): ${String(counts.newer)}`,
    `version file unreadable (refused): ${String(counts.unreadableVersionFile)}`,
    ...unreadableLines(counts),
    `with a stream: ${String(counts.withStream)}`,
    `with no usable tree (the tree channel's first line and last complete line must be stored entries): ${String(counts.noUsableTree)}`,
    `  of them with a stream (their sessions are lost without the stream fallback): ${String(counts.noUsableTreeWithStream)}`,
    `  of them with channels: ${String(counts.noUsableTreeWithChannels)}`,
    `  of them with neither channels nor a stream: ${String(counts.noUsableTreeNothingElse)}`,
    `half forms (channels, no tree, no stream): ${String(counts.halfForms)}`,
    `live (newest file under 10 minutes old; counted, not judged): ${String(counts.live)}`,
    idsLine({ label: 'stuck conversation ids', ids: counts.stuckIds, total: counts.stuck }),
    `Read only. "stuck: 0" does not prove the chain will finish every conversation. Not checked: ${counts.notChecked.join('; ')}.`,
  ];
}

/** What the tool was asked to do, from its arguments: the folder and whether to print JSON; or what is wrong. */
export function parseCensusArgs(
  args: readonly string[],
): { folder: string; json: boolean } | { problem: string } {
  const json = args.includes('--json');
  const rest = args.filter((arg) => arg !== '--json');
  const [folder, ...extra] = rest;

  if (folder === undefined || folder.startsWith('--') || extra.length > 0) {
    return { problem: 'wrong arguments' };
  }

  return { folder, json };
}
