import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';
import { AGENTS_NAME, TREE_LOG_NAME } from './format-census.constants.js';
import { completeFirstLine, lastCompleteLine } from './read-file-ends.helper.js';

/** `text` as JSON, or `undefined` when it is not; only a syntax error is "not JSON". */
function parsedOrNothing(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (caughtError) {
    if (caughtError instanceof SyntaxError) return undefined;
    throw caughtError;
  }
}

/**
 * Whether the tree channel's first line and its last complete line are both stored channel entries.
 * Reads the two ends of the log and nothing between, so a log of any size costs the same; a log
 * damaged in the middle is not seen, and that is not what "usable" asks. The folder has been checked
 * (`assertReadableFolder`): the log is a regular file, not a link.
 */
export async function treeIsUsable(folder: string): Promise<boolean> {
  const file = path.join(folder, TREE_LOG_NAME);
  const first = await completeFirstLine(file);
  const last = await lastCompleteLine(file);

  return [first, last].every(
    (line) =>
      line !== undefined && storedChannelEntrySchema.safeParse(parsedOrNothing(line)).success,
  );
}

/** The modification time of `file` in milliseconds, links not followed; 0 for one that is not there. */
async function mtimeOf(file: string): Promise<number> {
  try {
    return (await lstat(file)).mtimeMs;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return 0;
    throw caughtError;
  }
}

/**
 * The newest modification time among the conversation's files: the ones the evidence names (its
 * folder and its channels) and its sub-agents' histories, one `lstat` each. Never reads a file.
 */
export async function newestMtimeMs(params: {
  folder: string;
  names: ReadonlySet<string>;
}): Promise<number> {
  const { folder, names } = params;
  const agentsPath = path.join(folder, AGENTS_NAME);
  const agents = names.has(AGENTS_NAME) ? await readdir(agentsPath) : [];
  const files = [
    folder,
    ...[...names].map((name) => path.join(folder, name)),
    ...agents.map((name) => path.join(agentsPath, name)),
  ];
  const times = await Promise.all(files.map(mtimeOf));

  return Math.max(0, ...times);
}
