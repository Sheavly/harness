import { MAX_LISTED_IDS, NOT_CHECKED } from './format-census.constants.js';
import type { CensusCounts, CensusEntry } from './format-census.types.js';

/** The entries that were read, with the ones that could not be read apart. */
function splitEntries(entries: readonly CensusEntry[]) {
  const read = entries.flatMap((entry) => (entry.kind === 'read' ? [entry] : []));
  const unreadable = entries.flatMap((entry) => (entry.kind === 'unreadable' ? [entry] : []));

  return { read, unreadable };
}

/** How many conversations are at each version, stamped and inferred apart, oldest version first. */
function versionCounts(entries: readonly (CensusEntry & { kind: 'read' })[]) {
  const byVersion = new Map<number, { stamped: number; inferred: number }>();

  for (const { version } of entries) {
    if (version.kind === 'unreadable') continue;

    const counts = byVersion.get(version.version) ?? { stamped: 0, inferred: 0 };

    counts[version.kind] += 1;
    byVersion.set(version.version, counts);
  }

  return [...byVersion.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([version, counts]) => ({ version, ...counts }));
}

/** How many unreadable conversations there are for each code, by code. */
function codeCounts(unreadable: readonly { code: string }[]): CensusCounts['unreadableCodes'] {
  const counts = new Map<string, number>();

  for (const { code } of unreadable) counts.set(code, (counts.get(code) ?? 0) + 1);

  return [...counts.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, count]) => ({ code, count }));
}

/**
 * The census of `entries`: counts, and the ids of the stuck and of the unreadable ones (the first
 * `MAX_LISTED_IDS` each). `steps` are the chain's step names in order, so `steps.length` is the
 * version the code reads. Pure.
 */
export function tallyCensus(params: {
  entries: readonly CensusEntry[];
  steps: readonly string[];
  notFolders: number;
  conversationsFolders: number;
}): CensusCounts {
  const { entries, steps, notFolders, conversationsFolders } = params;
  const latest = steps.length;
  const { read, unreadable } = splitEntries(entries);
  const stopped = read.filter(({ verdict }) => verdict !== undefined && verdict.state !== 'clear');
  const pending = read.filter(({ below, verdict }) => below && verdict?.state === 'clear');
  const withoutTree = read.filter(({ noUsableTree }) => noUsableTree);
  const countState = (state: string) =>
    stopped.filter(({ verdict }) => verdict?.state === state).length;
  // What the chain would refuse: an optional step that stops leaves the conversation open.
  const refused = stopped.filter(({ verdict }) => verdict?.state !== 'optional_skipped');

  return {
    latest,
    conversationsFolders,
    conversations: read.length,
    notFolders,
    versions: versionCounts(read),
    current: read.filter(
      ({ version }) => version.kind !== 'unreadable' && version.version === latest,
    ).length,
    below: read.filter(({ below }) => below).length,
    stuck: refused.length,
    checkFailed: countState('check_failed'),
    optionalSkipped: countState('optional_skipped'),
    pending: pending.length,
    unjudged: pending.filter(({ verdict }) => verdict?.unjudged === true).length,
    stuckBefore: steps
      .map((step, index) => ({
        step,
        count: refused.filter(
          ({ verdict }) =>
            verdict !== undefined && verdict.state !== 'clear' && verdict.step === index,
        ).length,
      }))
      .filter(({ count }) => count > 0),
    newer: read.filter(({ newer }) => newer).length,
    unreadableVersionFile: read.filter(({ version }) => version.kind === 'unreadable').length,
    unreadable: unreadable.length,
    unreadableCodes: codeCounts(unreadable),
    withStream: read.filter(({ hasStream }) => hasStream).length,
    noUsableTree: withoutTree.length,
    noUsableTreeWithStream: withoutTree.filter(({ hasStream }) => hasStream).length,
    noUsableTreeWithChannels: withoutTree.filter(({ hasChannels }) => hasChannels).length,
    noUsableTreeNothingElse: withoutTree.filter(
      ({ hasStream, hasChannels }) => !hasStream && !hasChannels,
    ).length,
    halfForms: read.filter(({ halfForm }) => halfForm).length,
    live: read.filter(({ live }) => live).length,
    stuckIds: refused.slice(0, MAX_LISTED_IDS).map(({ id }) => id),
    unreadableIds: unreadable.slice(0, MAX_LISTED_IDS).map(({ id }) => id),
    notChecked: [...NOT_CHECKED],
  };
}
