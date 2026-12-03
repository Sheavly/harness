import { stat } from 'node:fs/promises';
import path from 'node:path';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { ReplayReadError } from '../errors/replay.errors.js';
import { emptyDamage, entryOfLine } from './channel-reader.helper.js';
import { readFileLines } from './channel-lines.helper.js';
import { parseLoggedLine } from './channel-line.utils.js';
import type { FilePool } from './file-pool.service.js';
import { RUN_LOG_FILE } from './replay.constants.js';
import type { ChannelDamage, ReplayEntry } from './replay.types.js';

/**
 * A workbook run's log of channels, if `folder` has one: `channels.jsonl`, a plain file. A run
 * folder is not a conversation's and has no `channels/` folder of its own.
 */
export async function findRunLog(folder: string): Promise<string | undefined> {
  const file = path.join(folder, RUN_LOG_FILE);

  try {
    return (await stat(file)).isFile() ? file : undefined;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return undefined;
    throw caughtError;
  }
}

/**
 * Opens a run's log for reading, one entry at a time, in the order the run's entries arrived,
 * which is the order the log holds them: the entries of several channels are in one file, each
 * saying its own channel, so there is nothing to merge. A line that is not an entry is skipped and
 * counted in `damage`, as a channel's file is read (`openChannel`), and a last line with no
 * terminator is a write cut off. The order of arrival is not checked: the entries of different
 * channels are not in the order a conversation's own stamps give them. `damage` is whole once
 * `entries` has finished. A file that cannot be read throws `ReplayReadError`.
 */
export function openRunLog(params: { file: string; pool: FilePool }): {
  entries: AsyncGenerator<ReplayEntry>;
  damage: ChannelDamage;
} {
  const { file, pool } = params;
  const damage = emptyDamage();

  async function* entries() {
    try {
      for await (const line of readFileLines({ file, pool })) {
        const entry = entryOfLine({ line, parse: parseLoggedLine, damage });

        if (entry !== undefined) yield entry;
      }
    } catch (caughtError) {
      throw new ReplayReadError({ file: RUN_LOG_FILE, cause: caughtError });
    }
  }

  return { entries: entries(), damage };
}
