import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { Write } from '../render/render.types.js';
import {
  channelsToRead,
  checkChannelOptions,
  checkFromFits,
  chosenChannel,
} from './channel-select.utils.js';
import { FilePool } from './file-pool.service.js';
import { drawReplay, warnOfDamage } from './replay-channels.helper.js';
import { isTreeEntry } from './replay-entry.utils.js';
import { viewsDrawerFor } from './replay-views.helper.js';
import { RUN_LOG_FILE } from './replay.constants.js';
import type { ChannelFile, ReplayEntry, ReplayOptions } from './replay.types.js';
import { openRunLog } from './run-log.helper.js';

/**
 * The tree the run's log leaves, and the channels it holds, from one read of it. They name the
 * nodes and the main agents before the entries are drawn; the tree is the END state and never
 * seeds the fold that draws.
 */
async function readHead(params: {
  file: string;
  pool: FilePool;
}): Promise<{ tree: TreeView; files: ChannelFile[] }> {
  const { file, pool } = params;
  const channels = new Set<string>();
  let tree = emptyTree();

  for await (const entry of openRunLog({ file, pool }).entries) {
    channels.add(entry.channel);
    if (isTreeEntry(entry)) tree = applyTreeEntry({ tree, entry });
  }

  // Every channel lives in the one file; the name is what `--node` and the selection need.
  return { tree, files: [...channels].toSorted().map((channel) => ({ channel, file })) };
}

/** The entries of `log` that belong to the channels in `wanted`, as they come. */
async function* onlyChannels(params: {
  log: AsyncIterable<ReplayEntry>;
  wanted: ReadonlySet<string>;
}): AsyncGenerator<ReplayEntry> {
  for await (const entry of params.log) {
    if (params.wanted.has(entry.channel)) yield entry;
  }
}

/**
 * Replays a workbook run from its `channels.jsonl`: the entries in the order they arrived, drawn
 * through the item path the chat draws its own with (`drawReplay`, as for a conversation stored as
 * channels), or with `json` one entry per line. Which channels, and `--node` and `--from`, are as
 * for a conversation: the tree and the main agent's channel unless `--node` names one, or every
 * channel for `json`. Nothing is merged: a run's log is already in arrival order. A line that is
 * not an entry is skipped and said on `warn`, also when the replay fails half-way. Reads
 * `channels.jsonl` only, writes nothing, and makes no network or model call. Throws
 * `ReplayOptionError` for an option the form does not take, a cursor that does not fit the channel
 * or a node the run does not have, before anything is written, and `ReplayReadError` for a file it
 * cannot read.
 */
export async function replayRunLog(params: {
  options: ReplayOptions;
  file: string;
  write: Write;
  warn: Write;
  drained: () => Promise<void>;
  gone: () => boolean;
}): Promise<void> {
  const { options, file, write, warn, drained, gone } = params;
  const pool = new FilePool();

  checkChannelOptions(options);

  const { tree, files } = await readHead({ file, pool });
  const node = chosenChannel({ options, tree, files });

  checkFromFits({ options, tree, node });

  const wanted = new Set(
    channelsToRead({ files, tree, node, json: options.json }).map(({ channel }) => channel),
  );
  // The log holds every channel in one file: the first pass keeps the views channel's lines.
  const viewsLog = () =>
    onlyChannels({
      log: openRunLog({ file, pool }).entries,
      wanted: new Set([VIEWS_CHANNEL_NAME]),
    });
  const views = await viewsDrawerFor({
    entriesOf: viewsLog,
    options,
    selected: files.filter(({ channel }) => wanted.has(channel)),
  });
  const log = openRunLog({ file, pool });

  try {
    await drawReplay({
      options,
      views,
      merged: onlyChannels({ log: log.entries, wanted }),
      node,
      write,
      warn,
      drained,
      gone,
    });
  } finally {
    warnOfDamage({ channels: [{ channel: RUN_LOG_FILE, damage: log.damage }], warn });
  }
}
