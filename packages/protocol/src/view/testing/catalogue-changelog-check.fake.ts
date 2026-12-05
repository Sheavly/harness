import type { CatalogueChangelogEntry, CatalogueVersion } from '../view.types.js';

/** Whether `left` is a later version than `right`. */
function isLater(params: { left: CatalogueVersion; right: CatalogueVersion }): boolean {
  const { left, right } = params;

  return left.major > right.major || (left.major === right.major && left.minor > right.minor);
}

/**
 * What is wrong with the changelog, saying what to do. The newest entry's fingerprint must be
 * that of the code as it is, the version must be the newest entry's, versions must grow, and
 * two entries in a row must not describe the same state. A contributor who changes a view
 * schema, a `viewText` expectation or an SGR expectation is told to ADD an entry (a bumped
 * minor) with the new fingerprint. Versions must strictly grow and no two entries in a row share
 * a fingerprint.
 */
export function changelogProblems(params: {
  changelog: readonly CatalogueChangelogEntry[];
  version: CatalogueVersion;
  fingerprint: string;
}): string[] {
  const { changelog, version, fingerprint } = params;
  const latest = changelog.at(-1);

  if (!latest) return ['CATALOGUE_CHANGELOG is empty: it needs the entry of the first release'];

  const problems: string[] = [];

  if (latest.fingerprint !== fingerprint) {
    const next = `${latest.version.major}.${latest.version.minor + 1}`;

    problems.push(
      `The view catalogue changed (a view schema, a viewText expectation or an SGR expectation) since the newest CATALOGUE_CHANGELOG entry (${latest.version.major}.${latest.version.minor}). ` +
        `Add a NEW entry to CATALOGUE_CHANGELOG in catalogue.constants.ts: { version: { major: ${latest.version.major}, minor: ${latest.version.minor + 1} }, fingerprint: '${fingerprint}', summary: '<what changed>' }, ` +
        `set CATALOGUE_VERSION to ${next}, and run \`npm run schema -w @sheavly/protocol\`. Editing the newest entry in place is only for before the first public release; review is the only guard.`,
    );
  }

  if (latest.version.major !== version.major || latest.version.minor !== version.minor) {
    problems.push(
      'CATALOGUE_VERSION must equal the version of the newest CATALOGUE_CHANGELOG entry',
    );
  }

  changelog.forEach((entry, index) => {
    const before = changelog[index - 1];

    if (entry.summary.trim() === '') problems.push(`entry ${index}: add a summary`);

    if (before && !isLater({ left: entry.version, right: before.version })) {
      problems.push(`entry ${index}: the version must be later than the entry before it`);
    }

    if (before?.fingerprint === entry.fingerprint) {
      problems.push(`entry ${index}: records no change (same fingerprint as the entry before it)`);
    }
  });

  return problems;
}
