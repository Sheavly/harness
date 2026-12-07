import { lstat, open, readdir, rename, rm, type FileHandle } from 'node:fs/promises';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { RunConversionError } from '../errors/run-conversion.errors.js';
import { WorkbookNotFoundError } from '../errors/workbook.errors.js';
import { buildRunChannelEntries } from '../replay/legacy-stream/run-channels.helper.js';
import { conversionErrorOf } from '../replay/legacy-stream/run-channels.utils.js';
import {
  describeMigrationCounts,
  describeMigrationResult,
  emptyMigrationCounts,
  withMigrationResult,
} from './migrate.utils.js';
import type { WorkbookStore } from './store.service.js';
import {
  MIGRATE_PARTIAL_SUFFIX,
  MIGRATE_WRITE_CHUNK_CHARS,
  RUN_FILES,
} from './workbook.constants.js';
import type { RunId, RunMigrationCounts, RunMigrationResult } from './workbook.types.js';
import { channelLogLine } from './workbook.utils.js';

/**
 * Gives each run saved with the old stream the `channels.jsonl` a run recorded now has, built from
 * the run's own files (`sessions.sse`, `messages.json`, `run.json`), so replay reads it as it reads
 * any run. `runs` are run names as `show` takes them (an id, a number, a unique start); none means
 * every saved run. A run that already has `channels.jsonl`, or has no `sessions.sse`, is skipped,
 * so a second run converts nothing. A run that cannot be converted is told with its reason and
 * leaves the others alone; a run folder that is a link is refused, and so is a file over the size
 * cap. It reads and writes only inside `runs/`, only ever adds the one file,
 * and writes it whole or not at all (a partial file in the run's folder is removed, and a failure
 * leaves none under the final name). Prints through `write`; the counts say how it went.
 */
export async function migrateRuns(params: {
  store: WorkbookStore;
  runs: readonly string[];
  write: (text: string) => void;
  /** The most bytes read of a run's `sessions.sse` or `messages.json`; `MIGRATE_MAX_FILE_BYTES` by default. */
  maxFileBytes?: number | undefined;
}): Promise<RunMigrationCounts> {
  const { store, runs, write, maxFileBytes } = params;
  const named = runs.length > 0;
  let counts = emptyMigrationCounts();

  for (const wanted of named ? runs : await store.runIds()) {
    const resolved = await resolvedRun({ store, wanted });
    const run: string = resolved.id ?? wanted;
    const result =
      resolved.id === undefined
        ? resolved.result
        : await migrateRun({ store, id: resolved.id, maxFileBytes });

    counts = withMigrationResult({ counts, result });

    if (named || result.outcome !== 'skipped') {
      write(`${describeMigrationResult({ run, result })}\n`);
    }
  }

  write(`${describeMigrationCounts(counts)}\n`);

  return counts;
}

/** The run a name stands for, resolved as `show` resolves it; a name that is none is refused. */
async function resolvedRun(params: {
  store: WorkbookStore;
  wanted: string;
}): Promise<{ id: RunId; result?: undefined } | { id?: undefined; result: RunMigrationResult }> {
  try {
    return { id: await params.store.resolveRun(params.wanted) };
  } catch (caughtError) {
    if (!(caughtError instanceof WorkbookNotFoundError)) throw caughtError;

    return { result: { outcome: 'failed', reason: 'unknown_run' } };
  }
}

/** One run: skipped when there is nothing to do, else converted or failed with a reason. */
async function migrateRun(params: {
  store: WorkbookStore;
  id: RunId;
  maxFileBytes?: number | undefined;
}): Promise<RunMigrationResult> {
  const paths = params.store.paths(params.id);

  try {
    // A link is never followed: the log would be written into whatever folder it points at.
    const folder = await lstat(paths.dir);

    if (!folder.isDirectory()) return { outcome: 'failed', reason: 'not_a_run_folder' };

    const files = await readdir(paths.dir);

    if (files.includes(RUN_FILES.channels)) return { outcome: 'skipped', reason: 'has_channels' };

    if (!files.includes(RUN_FILES.sessions)) return { outcome: 'skipped', reason: 'no_stream' };

    const entries = await buildRunChannelEntries({
      folder: paths.dir,
      maxFileBytes: params.maxFileBytes,
    });

    await writeWholeLog({ file: paths.channels, entries });

    return { outcome: 'converted', entries: entries.length };
  } catch (caughtError) {
    // The reason is a label: what was thrown may name a path, and is never told.
    const reason = caughtError instanceof RunConversionError ? caughtError.reason : 'unexpected';

    return { outcome: 'failed', reason };
  }
}

/**
 * Writes `entries` as the log at `file`: to a partial file beside it, then moved to its name, so
 * the log is there whole or not at all. The partial file is removed when the write fails, and the
 * failure told is the write's, never the removal's.
 */
async function writeWholeLog(params: {
  file: string;
  entries: readonly ChannelEntry[];
}): Promise<void> {
  const { file, entries } = params;
  const partial = `${file}${MIGRATE_PARTIAL_SUFFIX}`;

  await clearStalePartial(partial);

  // Created exclusively, so a file put there since is never written through; and outside the try,
  // so a partial that is not ours is not removed.
  const handle = await open(partial, 'wx');

  try {
    try {
      await writeInPieces({ handle, entries });
    } finally {
      await handle.close();
    }

    await rename(partial, file);
  } catch (caughtError) {
    await removePartialAfter({ partial, failure: caughtError });
    throw caughtError;
  }
}

/**
 * Removes what an earlier crash left at the partial's name: a file, or a link itself (`rm` never
 * follows one, so what it points at is untouched). A folder there is refused, not emptied.
 */
async function clearStalePartial(partial: string): Promise<void> {
  // Not `recursive`: a folder makes `rm` fail, and nothing in it is touched.
  await rm(partial, { force: true });
}

/**
 * Removes the partial file after `failure`. A removal that fails too is told as an unexpected
 * conversion failure, which is what the write's own failure is: the reason does not change.
 */
async function removePartialAfter(params: { partial: string; failure: unknown }): Promise<void> {
  try {
    await rm(params.partial, { force: true });
  } catch (caughtError) {
    throw new RunConversionError({
      reason: conversionErrorOf(params.failure).reason,
      cause: caughtError,
    });
  }
}

/** The entries as log lines, a piece of about `MIGRATE_WRITE_CHUNK_CHARS` at a time. */
async function writeInPieces(params: {
  handle: FileHandle;
  entries: readonly ChannelEntry[];
}): Promise<void> {
  const { handle, entries } = params;
  let pending = '';

  for (const entry of entries) {
    pending += channelLogLine(entry);

    if (pending.length < MIGRATE_WRITE_CHUNK_CHARS) continue;

    await handle.write(pending);
    pending = '';
  }

  await handle.write(pending);
}
