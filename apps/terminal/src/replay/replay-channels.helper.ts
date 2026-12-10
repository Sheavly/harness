import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { Renderer } from '../render/render.service.js';
import type { Write } from '../render/render.types.js';
import { itemsOfAttachedEntry } from '../transcript/transcript.utils.js';
import { damageLines } from './channel-damage.utils.js';
import { mergeEntries } from './channel-merge.helper.js';
import { openChannel } from './channel-reader.helper.js';
import {
  channelsToRead,
  checkChannelOptions,
  checkFromFits,
  chosenChannel,
  skippedByFrom,
} from './channel-select.utils.js';
import { FilePool } from './file-pool.service.js';
import { isTreeEntry, isUsageEntry, isViewsEntry } from './replay-entry.utils.js';
import { viewsDrawerFor } from './replay-views.helper.js';
import type { ViewsDrawer } from './replay-views.types.js';
import type {
  ChannelDamage,
  ChannelFile,
  EntryLoop,
  FoldedEntry,
  ReplayEntry,
  ReplayOptions,
} from './replay.types.js';
import { readTree } from './tree-pass.helper.js';

/**
 * The entries of `merged`, each with the tree before and after it: the tree entries are folded in
 * as they come (`applyTreeEntry`) from the empty tree, so an entry is drawn with the tree as it
 * was then, as the chat's live attach draws it. It must not start from the tree the channel ends
 * with: a node whose opening is not in the log would be compared with its own end state, and a
 * change it says would not be seen. The
 * entries `skip` names are folded and not yielded.
 */
async function* foldTree(params: {
  merged: AsyncIterable<ReplayEntry>;
  skip: (entry: ReplayEntry) => boolean;
}): AsyncGenerator<FoldedEntry> {
  let tree = emptyTree();

  for await (const entry of params.merged) {
    const before = tree;

    if (isTreeEntry(entry)) tree = applyTreeEntry({ tree, entry });
    if (!params.skip(entry)) yield { entry, before, after: tree };
  }
}

/**
 * Draws each entry through the item path the live chat uses (`itemsOfAttachedEntry`, then
 * `Renderer.item`). The usage channel has no item, and an entry of the views channel is drawn by
 * `views` (nothing without it) where the views channel's entry stands in the merge. A channel in the earlier form (events instead
 * of items) can leave a tool running, which is said, since the renderer would leave it unmentioned.
 * Returns how many entries it was given.
 */
async function drawItems(params: EntryLoop): Promise<number> {
  const { folded, views, write, drained, gone } = params;
  const renderer = new Renderer(write);
  let count = 0;

  for await (const { entry, before, after } of folded) {
    count += 1;

    if (isViewsEntry(entry)) {
      const drawn = views?.draw(entry) ?? '';

      if (drawn !== '') write(drawn);
    } else if (!isUsageEntry(entry)) {
      for (const item of itemsOfAttachedEntry({ entry, before, after })) renderer.item(item);
    }

    await drained();

    // Leaving the loop closes the merge and its files: nobody is reading what is drawn next.
    if (gone()) return count;
  }

  if (renderer.running.length > 0) {
    write(
      `\n… the channel ends with ${String(renderer.running.length)} tool call(s) still running\n`,
    );
  }

  return count;
}

/** Writes each entry as one JSON line: what the channel's file holds, in the contract's form. */
async function writeJson(params: EntryLoop): Promise<number> {
  const { folded, write, drained, gone } = params;
  let count = 0;

  for await (const { entry } of folded) {
    count += 1;
    write(`${JSON.stringify(entry)}\n`);
    await drained();

    if (gone()) return count;
  }

  return count;
}

/**
 * Says what was wrong with each file that was read (`channel` names it), on `warn`, never mixed
 * into the output.
 */
export function warnOfDamage(params: {
  channels: readonly { channel: string; damage: ChannelDamage }[];
  warn: Write;
}): void {
  for (const { channel, damage } of params.channels) {
    for (const line of damageLines({ channel, damage })) params.warn(`✗ ${line}\n`);
  }
}

/**
 * Draws the entries of `merged`, which must come in the order they happened, each with the tree
 * around it: the rendered log, or with `json` one entry per line, leaving out those `--from` skips
 * (the entries of the channel `node` names before the cursor). Says so when there were none.
 * Reading what it is given is its caller's: it stops at the next entry once `gone` says the
 * output has, and the caller closes what it reads. `views` draws the entries of the views channel
 * the merge holds (the caller made it from a first pass over that channel) and says what it left
 * out once every entry is drawn.
 */
export async function drawReplay(params: {
  options: ReplayOptions;
  merged: AsyncIterable<ReplayEntry>;
  node: string | undefined;
  views?: ViewsDrawer | undefined;
  write: Write;
  warn: Write;
  drained: () => Promise<void>;
  gone: () => boolean;
}): Promise<void> {
  const { options, merged, node, views, write, warn, drained, gone } = params;
  const folded = foldTree({ merged, skip: skippedByFrom({ node, from: options.from }) });
  const count = options.json
    ? await writeJson({ folded, write, drained, gone })
    : await drawItems({ folded, ...(views !== undefined && { views }), write, drained, gone });

  if (count === 0) sayNothingToReplay({ from: options.from, json: options.json, write, warn });

  if (views !== undefined && !gone()) sayWhatViewsLeftOut({ views, write, warn });
}

/** Says what the views drawer left out, on `write` (a note in the log) and on `warn` (a damaged entry). */
function sayWhatViewsLeftOut(params: { views: ViewsDrawer; write: Write; warn: Write }): void {
  const { write, warn } = params;
  const ending = params.views.finish();

  if (ending.write !== '') write(ending.write);
  if (ending.warn !== '') warn(ending.warn);
}

/**
 * Replays a conversation stored as channels: the entries of the channels `options` select, merged
 * in the order they were written, each drawn through the item path the chat draws its own with,
 * or with `json` one entry per line. Which channels: `--node`'s one; else, for `json`, every one;
 * else the tree and the main agent's, as the chat shows them. `--from` starts that one channel at a
 * cursor. A channel is read a line at a time, through `pool` (at most `MAX_OPEN_FILES` files open
 * at once), and merged with its neighbours one entry each, so memory is the number of channels.
 * A line that is not an entry is skipped and said on `warn`, as is a channel out of order within
 * itself, also when the replay fails half-way (a file that vanished) or the reader leaves: what was
 * found so far is never lost. Reads nothing but `channels/*.jsonl`, writes nothing, and makes no
 * network or model call. Stops at the next entry once `gone` says the output has. Throws
 * `ReplayOptionError` for an option the form does not take, a cursor that does not fit the
 * channel or a node it does not have, before anything is read from a channel or written, and
 * `ReplayReadError` for a file it cannot read.
 */
export async function replayChannels(params: {
  options: ReplayOptions;
  files: readonly ChannelFile[];
  write: Write;
  warn: Write;
  drained: () => Promise<void>;
  gone: () => boolean;
  pool?: FilePool;
}): Promise<void> {
  const { options, files, write, warn, drained, gone } = params;
  const pool = params.pool ?? new FilePool();

  checkChannelOptions(options);

  // The end state of the tree names the nodes and the main agents; it never seeds the fold below.
  const tree = await readTree({ files, pool });
  const node = chosenChannel({ options, tree, files });

  checkFromFits({ options, tree, node });

  const selected = channelsToRead({ files, tree, node, json: options.json });
  const views = await viewsDrawerFor({
    options,
    selected,
    entriesOf: (channel) => openChannel({ channel, pool }).entries,
  });
  const channels = selected.map((channel) => openChannel({ channel, pool }));

  try {
    await drawReplay({
      options,
      merged: mergeEntries(channels.map(({ entries }) => entries)),
      node,
      views,
      write,
      warn,
      drained,
      gone,
    });
  } finally {
    warnOfDamage({ channels, warn });
  }
}

/**
 * Says an empty selection was empty, instead of printing nothing: on `write` for the log, on `warn`
 * for `--json`, whose output is data a pipe reads.
 */
function sayNothingToReplay(params: {
  from: string | undefined;
  json: boolean;
  write: Write;
  warn: Write;
}): void {
  const { from, json, write, warn } = params;
  const text = from === undefined ? 'No entries to replay.\n' : `No entries at or after ${from}.\n`;

  if (json) {
    if (from !== undefined) warn(text);

    return;
  }

  write(text);
}
