import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { OutputRef } from '@sheavly/protocol/output/output.types';
import { outputRefSchema } from '@sheavly/protocol/output/output.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { removeFile } from '../safe-path/safe-path.helper.js';
import { LOG_EXTENSION, RECORD_EXTENSION } from './output-store.constants.js';

type FinishedLog = { ref: OutputRef; bytes: number; modifiedMs: number };

/**
 * Removes up to `count` of the oldest finished logs in `folder` (by last write), each with its
 * record. `isRunning` is asked for each log just before it is removed, so a capture that started
 * after the folder was listed is never touched. `onEvicted` is told of each log as soon as its
 * file is gone, so the caller's counts stay right when a later removal throws. It assumes it is
 * the only remover of the folder (callers run it one at a time), so every log it removes is
 * counted once. Only regular files named by a reference are considered: a link or folder named
 * like a log is left alone. A folder that does not exist frees nothing.
 */
export async function evictOldestLogs(params: {
  folder: string;
  isRunning: (ref: OutputRef) => boolean;
  count: number;
  onEvicted: (freed: { bytes: number }) => void;
}): Promise<void> {
  const { folder, isRunning, count, onEvicted } = params;
  const finished = await finishedLogs(folder);
  const oldest = finished.sort((a, b) => a.modifiedMs - b.modifiedMs);
  let evicted = 0;

  for (const log of oldest) {
    if (evicted >= count) return;
    if (isRunning(log.ref)) continue;

    // The log goes first: a crash between the two leaves a record with no log, which nothing reads.
    await removeFile({ folder, name: log.ref, extension: LOG_EXTENSION });
    onEvicted({ bytes: log.bytes });
    evicted += 1;
    await removeFile({ folder, name: log.ref, extension: RECORD_EXTENSION });
  }
}

async function finishedLogs(folder: string): Promise<FinishedLog[]> {
  let entries;

  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return [];
    throw caughtError;
  }

  const found: FinishedLog[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(LOG_EXTENSION)) continue;

    const ref = outputRefSchema.safeParse(entry.name.slice(0, -LOG_EXTENSION.length));

    if (!ref.success) continue;

    try {
      const info = await stat(path.join(folder, entry.name));

      found.push({ ref: ref.data, bytes: info.size, modifiedMs: info.mtimeMs });
    } catch (caughtError) {
      if (!isMissingPath(caughtError)) throw caughtError;
    }
  }

  return found;
}
