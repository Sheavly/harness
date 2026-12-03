import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { openChannel } from './channel-reader.helper.js';
import { ChannelTally } from './channel-tally.service.js';
import { summarizeConversation } from './channels-summary.utils.js';
import { FilePool } from './file-pool.service.js';
import { readIndexTitle } from './index-title.helper.js';
import { isTreeEntry } from './replay-entry.utils.js';
import { RUN_LOG_FILE } from './replay.constants.js';
import type { ChannelDamage, ChannelFile, ChannelsSummary } from './replay.types.js';
import { openRunLog } from './run-log.helper.js';

/**
 * What a workbook run's log of channels says about itself, as `summarizeChannels` says it of a
 * conversation: the entries of each channel it holds, the nodes the tree ends with and what is wrong
 * with the file (one file, so one damage, under its own name). A run has no `index.json`, so no
 * title. Reads `channels.jsonl` only.
 */
export async function summarizeRunLog(params: {
  folder: string;
  file: string;
}): Promise<ChannelsSummary> {
  const { folder, file } = params;
  const open = openRunLog({ file, pool: new FilePool() });
  const tallies = new Map<string, ChannelTally>();
  let tree = emptyTree();

  for await (const entry of open.entries) {
    const tally = tallies.get(entry.channel) ?? new ChannelTally(entry.channel);

    tally.add(entry);
    tallies.set(entry.channel, tally);
    if (isTreeEntry(entry)) tree = applyTreeEntry({ tree, entry });
  }

  return summarizeConversation({
    tallies: [...tallies.values()],
    damages: [{ channel: RUN_LOG_FILE, damage: open.damage }],
    tree,
    index: await readIndexTitle(folder),
  });
}

/**
 * What a conversation stored as channels says about itself (`summarizeConversation`), whatever the
 * options of a replay: the whole of every channel, read one after another a line at a time, so
 * a gap before a `--from` is still found and no bad line stops the count. The tree is read first,
 * since it says which agent is the main one. Reads `channels/*.jsonl` and `index.json`, writes
 * nothing, and makes no network or model call.
 */
export async function summarizeChannels(params: {
  folder: string;
  files: readonly ChannelFile[];
}): Promise<ChannelsSummary> {
  const { folder, files } = params;
  const pool = new FilePool();
  const tallies: ChannelTally[] = [];
  const damages: { channel: string; damage: ChannelDamage }[] = [];
  let tree = emptyTree();
  const treeFirst = files.toSorted(
    (a, b) => Number(b.channel === TREE_CHANNEL_NAME) - Number(a.channel === TREE_CHANNEL_NAME),
  );

  for (const file of treeFirst) {
    const open = openChannel({ channel: file, pool });
    const tally = new ChannelTally(file.channel);

    for await (const entry of open.entries) {
      tally.add(entry);
      if (isTreeEntry(entry)) tree = applyTreeEntry({ tree, entry });
    }

    tallies.push(tally);
    damages.push({ channel: file.channel, damage: open.damage });
  }

  return summarizeConversation({ tallies, damages, tree, index: await readIndexTitle(folder) });
}
