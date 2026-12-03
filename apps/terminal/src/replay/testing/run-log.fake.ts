import path from 'node:path';
import { writeTextFile } from '@sheavly/storage/json-file/json-file.helper';
import { conversationChannels } from './conversation.fake.js';

/** The write order stamp of `entry`: zero for one that has none. */
function orderOf(entry: object): number {
  return 'order' in entry && typeof entry.order === 'number' ? entry.order : 0;
}

/**
 * Test-only: the entries of `channels` (those of `conversationChannels` unless given) in the order
 * they were written, as a workbook run's `channels.jsonl` holds them, one object a line. The usage
 * channel is not in a run's log: it follows the tree and the nodes' channels only.
 */
export function runLogEntries(
  channels: Record<string, readonly object[]> = conversationChannels(),
): object[] {
  return Object.entries(channels)
    .filter(([name]) => name !== 'usage')
    .flatMap(([, entries]) => entries)
    .toSorted((a, b) => orderOf(a) - orderOf(b));
}

/** Test-only: writes `channels.jsonl` in `folder`, a line for each of `runLogEntries(channels)`. */
export async function writeRunLog(params: {
  folder: string;
  channels?: Record<string, readonly object[]>;
}): Promise<string> {
  const file = path.join(params.folder, 'channels.jsonl');

  await writeTextFile({
    file,
    text: runLogEntries(params.channels)
      .map((entry) => `${JSON.stringify(entry)}\n`)
      .join(''),
  });

  return file;
}
