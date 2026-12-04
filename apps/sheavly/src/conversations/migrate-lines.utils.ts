import { BAR_MIN_WIDTH, BAR_WIDTH, REASON_MAX } from './migrate.constants.js';
import type {
  MigrationPlace,
  MigrationResult,
  MigrationTally,
  MigrationUnderway,
} from './migrate.types.js';
import { escapeLine } from './escape-line.utils.js';
import { formatElapsed, percentOf, progressBar, spinnerFrame } from './progress-bar.utils.js';
import { shortId } from './short-id.utils.js';

/** `[12/40] 3f9a2c1e`: which conversation of the run a line is about. */
export function placeLabel(place: MigrationPlace): string {
  return `[${String(place.index)}/${String(place.count)}] ${shortId(place.id)}`;
}

/** The channels written so far, as `7/13 channels`. */
function channelCount(params: { done: number; total: number }): string {
  return `${String(params.done)}/${String(params.total)} channels`;
}

/** ` · all 27%` when the run has several conversations: how many are finished of all of them. */
function overallPart(overall: number | undefined): string {
  return overall === undefined ? '' : ` · all ${String(overall)}%`;
}

/** The line of a migration that has no total yet, shortened to the first form that fits `max`. */
function planningLine(params: {
  label: string;
  frame: number;
  elapsed: string;
  overall: number | undefined;
  max: number;
}): string {
  const { label, frame, elapsed, overall, max } = params;
  const head = `${label}  ${spinnerFrame(frame)} planning…`;
  const forms = [
    `${head}  ${elapsed}${overallPart(overall)}`,
    `${head}  ${elapsed}`,
    head,
    `${label}  ${spinnerFrame(frame)}`,
  ];

  return (forms.find((form) => form.length <= max) ?? label).slice(0, max);
}

/**
 * The line with a bar, in the first form that fits `max`: whole, then without the overall percent,
 * then without the time, then with a narrower bar (down to `BAR_MIN_WIDTH`), then without the
 * channel count. When even that does not fit, the percent stays and the label is cut.
 */
function writingLine(params: {
  label: string;
  status: MigrationUnderway & { total: number };
  elapsed: string;
  overall: number | undefined;
  max: number;
}): string {
  const { label, status, elapsed, overall, max } = params;
  const { done, total } = status;
  const percent = `${String(percentOf({ done, total }))}%`;
  const counted = channelCount({ done, total });
  const forms = [
    { suffix: `  ${counted} · ${elapsed}${overallPart(overall)}`, narrowest: BAR_WIDTH },
    { suffix: `  ${counted} · ${elapsed}`, narrowest: BAR_WIDTH },
    { suffix: `  ${counted}`, narrowest: BAR_MIN_WIDTH },
    { suffix: '', narrowest: BAR_MIN_WIDTH },
  ];

  for (const { suffix, narrowest } of forms) {
    const head = `${label}  [`;
    const tail = `] ${percent}${suffix}`;
    const width = Math.min(BAR_WIDTH, max - head.length - tail.length);

    if (width >= narrowest) return `${head}${progressBar({ done, total, width })}${tail}`;
  }

  const room = Math.max(0, max - percent.length - 2);

  return `${label.slice(0, room)}  ${percent}`.slice(0, max);
}

/**
 * The line a terminal redraws: a bar with its percent and channel count once the server knows how
 * many channels there are, a spinner while it is still planning. `frame` turns the spinner;
 * `overall` is the percent of the run's conversations already finished, for a run of several.
 * The line is never wider than `columns - 1`, so a terminal never wraps it (a wrapped line would
 * leave rows the redraw cannot clear): the extras go first, the percent last.
 */
export function barLine(params: {
  label: string;
  status: MigrationUnderway;
  elapsedMs: number;
  frame: number;
  columns: number;
  overall?: number;
}): string {
  const { label, status, elapsedMs, frame, columns, overall } = params;
  const { total } = status;
  const elapsed = formatElapsed(elapsedMs);
  const max = Math.max(1, columns - 1);

  if (total === undefined) return planningLine({ label, frame, elapsed, overall, max });

  return writingLine({ label, status: { ...status, total }, elapsed, overall, max });
}

/** The line a run without a terminal writes as work goes on: no bar, no redraw. */
export function plainLine(params: {
  label: string;
  status: MigrationUnderway;
  elapsedMs: number;
}): string {
  const { label, status, elapsedMs } = params;
  const { done, total } = status;
  const elapsed = formatElapsed(elapsedMs);

  if (total === undefined) return `${label} planning… ${elapsed}`;

  const percent = String(percentOf({ done, total }));

  return `${label} ${percent}% ${channelCount({ done, total })} · ${elapsed}`;
}

/** The line that starts a conversation's work without a terminal. */
export function startLine(label: string): string {
  return `${label} migrating…`;
}

/** The line that ends a conversation that did work: `[12/40] 3f9a2c1e migrated · 38s`. */
export function finalLine(params: { label: string; text: string; elapsedMs: number }): string {
  return `${params.label} ${params.text} · ${formatElapsed(params.elapsedMs)}`;
}

/** A reason or code the server sent, as one short line of data: it is the server's text, not ours. */
function shownReason(reason: string): string {
  return escapeLine({ text: reason, max: REASON_MAX });
}

/**
 * What a conversation that did work is told as its last line; nothing for one only counted. A
 * migration that finished while this process waited after a timeout says so.
 */
export function lastWord(result: MigrationResult): string | undefined {
  if (result.kind === 'migrated') {
    return result.afterTimeout ? 'migrated (finished while waiting)' : 'migrated';
  }

  return result.kind === 'failed' ? `failed (${shownReason(result.reason)})` : undefined;
}

/** The failures' reasons as `incomplete ×1, quota ×2`, the most frequent first, written as data. */
function reasonsOf(failed: MigrationTally['failed']): string {
  const counts = new Map<string, number>();

  for (const { reason } of failed) {
    const shown = shownReason(reason);

    counts.set(shown, (counts.get(shown) ?? 0) + 1);
  }

  return [...counts]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))
    .map(([reason, count]) => `${reason} ×${String(count)}`)
    .join(', ');
}

/** A number with thousands separators, the same whatever the user's locale. */
function grouped(count: number): string {
  return count.toLocaleString('en-US');
}

/** How many conversations of the run are finished, as a whole percent; 100 for an empty run. */
export function overallPercent(params: { finished: number; count: number }): number {
  return params.count === 0 ? 100 : percentOf({ done: params.finished, total: params.count });
}

/**
 * What a run printed on stdout: the counts, then (for a run of several conversations) how many of
 * them it got through. `count` is the conversations the run was to do, which an interrupted run
 * did not all reach.
 */
export function summaryText(params: { tally: MigrationTally; count: number }): string {
  const { tally, count } = params;
  const failed = tally.failed.length;
  const reasons = failed > 0 ? ` (reasons: ${reasonsOf(tally.failed)})` : '';
  const finished =
    tally.migrated + tally.hadChannels + tally.nothingToMigrate + tally.live + failed;
  const counts = [
    `Migrated ${grouped(tally.migrated)}`,
    `already had channels ${grouped(tally.hadChannels)}`,
    `nothing to migrate ${grouped(tally.nothingToMigrate)}`,
    `skipped live ${grouped(tally.live)}`,
    `failed ${grouped(failed)}${reasons}`,
  ].join(', ');
  const interrupted = tally.interrupted ? ', interrupted' : '';
  const overall =
    count > 1
      ? `\nProcessed ${grouped(finished)} of ${grouped(count)} conversations (${String(overallPercent({ finished, count }))}%)`
      : '';

  return `${counts}${interrupted}${overall}\n`;
}
