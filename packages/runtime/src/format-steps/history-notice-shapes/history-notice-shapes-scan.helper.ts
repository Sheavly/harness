import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import {
  AGENT_HISTORY_SUFFIX,
  AGENTS_FOLDER_NAME,
  MAIN_HISTORY_NAME,
} from './history-notice-shapes.constants.js';
import type { FileState, HistoriesScan } from './history-notice-shapes.types.js';
import { readLine } from './history-notice-shapes-line.utils.js';

/** The conversation's history files that exist: the main one and each sub-agent's, by name. */
export async function historyFilesOf(files: ConversationFiles): Promise<string[]> {
  const main = (await files.exists(MAIN_HISTORY_NAME)) ? [MAIN_HISTORY_NAME] : [];
  const agents = (await files.listFiles(AGENTS_FOLDER_NAME))
    .filter((name) => name.endsWith(AGENT_HISTORY_SUFFIX))
    .map((name) => `${AGENTS_FOLDER_NAME}/${name}`);

  return [...main, ...agents];
}

/**
 * What the history `name` is, read line by line and one line held at a time: `damaged` as soon as a
 * line that could be a notice is not a JSON record, or is past the line limit (it stops there),
 * `old` when some line has a snapshot of the old shape, else `current`. A line that is not a notice
 * is passed over unparsed, so a damaged one among them does not show: such a line is copied as it
 * is by a rewrite and stays as damaged as it was. A last line with no newline (a write cut off,
 * which the writer trims at its next open) is not a record and is not looked at.
 */
export async function fileStateOf(params: {
  files: ConversationFiles;
  name: string;
}): Promise<FileState> {
  let found: FileState = 'current';

  try {
    for await (const { text, terminated } of params.files.readTextLines(params.name)) {
      // A last line with no newline is a write cut off: the writer trims it at its next open.
      if (!terminated) continue;

      const line = readLine(text);

      if (line.state === 'damaged') return 'damaged';
      if (line.state === 'old') found = 'old';
    }
  } catch (caughtError) {
    // A line past the store's limit is damage the read proved; a disk that refuses the read is not.
    if (caughtError instanceof StoreError && caughtError.damaged) return 'damaged';
    throw caughtError;
  }

  return found;
}

/**
 * What every history of the conversation is: the files with an old line, and whether one is
 * damaged. A main history that is a link counts as damaged: a rename over it would replace the link
 * and leave its target as it was, so the conversation is left as it is.
 */
export async function scanHistories(files: ConversationFiles): Promise<HistoriesScan> {
  const old: string[] = [];

  if (await files.isLink(MAIN_HISTORY_NAME)) return { old, damaged: true };

  for (const name of await historyFilesOf(files)) {
    const state = await fileStateOf({ files, name });

    if (state === 'damaged') return { old, damaged: true };
    if (state === 'old') old.push(name);
  }

  return { old, damaged: false };
}
