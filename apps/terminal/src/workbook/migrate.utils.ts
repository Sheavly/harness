import type { RunMigrationCounts, RunMigrationResult } from './workbook.types.js';

/** The counts before any run was looked at. */
export function emptyMigrationCounts(): RunMigrationCounts {
  return { converted: 0, skipped: 0, failed: 0, failedByReason: {} };
}

/** `counts` with one more run's result. */
export function withMigrationResult(params: {
  counts: RunMigrationCounts;
  result: RunMigrationResult;
}): RunMigrationCounts {
  const { counts, result } = params;

  if (result.outcome === 'converted') return { ...counts, converted: counts.converted + 1 };

  if (result.outcome === 'skipped') return { ...counts, skipped: counts.skipped + 1 };

  const known = counts.failedByReason[result.reason] ?? 0;

  return {
    ...counts,
    failed: counts.failed + 1,
    failedByReason: { ...counts.failedByReason, [result.reason]: known + 1 },
  };
}

/** The line that tells what happened to one run: never anything the run holds, only labels. */
export function describeMigrationResult(params: {
  run: string;
  result: RunMigrationResult;
}): string {
  const { run, result } = params;

  if (result.outcome === 'converted') {
    return `✓ ${run}: converted to channels.jsonl (${String(result.entries)} entries)`;
  }

  if (result.outcome === 'skipped') return `· ${run}: skipped (${result.reason})`;

  return `✗ ${run}: failed (${result.reason})`;
}

/** 1 when any run could not be converted, else 0: a skipped run is not a failure. */
export function migrationExitCode(counts: RunMigrationCounts): number {
  return counts.failed > 0 ? 1 : 0;
}

/** The last lines of `migrate`: the three counts, and the failures by reason when there are some. */
export function describeMigrationCounts(counts: RunMigrationCounts): string {
  const lines = [
    `converted ${String(counts.converted)}, skipped ${String(counts.skipped)}, failed ${String(counts.failed)}`,
  ];
  const reasons = Object.entries(counts.failedByReason)
    .map(([reason, count]) => `${reason} ${String(count)}`)
    .join(', ');

  if (reasons !== '') lines.push(`failed by reason: ${reasons}`);

  return lines.join('\n');
}
