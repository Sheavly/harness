import {
  channelCursorKinds,
  cursorKind,
  cursorNumber,
} from '@sheavly/protocol/channel/channel.utils';
import type { CursorKind } from '@sheavly/protocol/channel/channel.types';
import { TREE_CHANNEL_NAME, USAGE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { ReplayOptionError } from '../errors/replay.errors.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { mainLineageOf } from '../transcript/transcript.utils.js';
import { FROM_CURSOR, MAX_CURSOR_DIGITS } from './replay.constants.js';
import type { ChannelFile, ReplayEntry, ReplayOptions } from './replay.types.js';

/**
 * The channels `--node` can name: the tree's own and the usage channel when the conversation has
 * a file for them, and every node the tree holds or has a channel file for, in the order they
 * come (each once).
 */
function selectableChannels(params: { tree: TreeView; files: readonly ChannelFile[] }): string[] {
  const { tree, files } = params;
  const own: string[] = files
    .map(({ channel }) => channel)
    .filter((channel) => channel === TREE_CHANNEL_NAME || channel === USAGE_CHANNEL_NAME);
  const nodes = [...tree.nodes.map(({ id }) => String(id)), ...files.map(({ channel }) => channel)];

  return [...new Set([...nodes.filter((id) => !own.includes(id)), ...own])];
}

/**
 * Checks the options a conversation stored as channels takes, before anything is read:
 * `--session` is for the old stream form, and `--from` is a cursor, which belongs to the one
 * channel `--node` names. Throws `ReplayOptionError`, saying what to use.
 */
export function checkChannelOptions(options: ReplayOptions): void {
  refuseSession(options);

  if (options.from === undefined) return;

  if (options.node === undefined) {
    throw new ReplayOptionError('--from is a cursor of one channel: name it with --node <id>');
  }

  if (!FROM_CURSOR.test(options.from)) {
    throw new ReplayOptionError(
      `--from takes a channel cursor such as s40, or b120 for a command's bytes: s or b and then at most ${String(MAX_CURSOR_DIGITS)} digits (a seq is for a conversation stored as an old stream; got "${plainTerminalText(options.from.slice(0, 40))}")`,
    );
  }
}

/**
 * Checks `--from` against the channel `node` names, once the tree says what the channel holds:
 * the tree's and the usage channel's cursors count entries (`s`), an agent's too, a command's or
 * a service's count bytes (`b`), and an extension's kind has either. A node the tree does not
 * hold (it has a file and no entry in the tree) is not checked: its cursors are whatever it has.
 * Throws `ReplayOptionError` for a cursor of the other kind, before anything is read or written. A
 * cursor past the channel's last is not an error: replay says it found no entries.
 */
export function checkFromFits(params: {
  options: ReplayOptions;
  tree: TreeView;
  node: string | undefined;
}): void {
  const { options, tree, node } = params;

  if (node === undefined || options.from === undefined) return;

  const kinds = cursorKindsOf({ tree, node });

  if (kinds.includes(cursorKind(options.from))) return;

  const example = kinds.includes('byte') ? 'bytes, such as b120' : 'entries, such as s40';

  throw new ReplayOptionError(
    `--from ${options.from} does not fit ${plainTerminalText(node)}, whose cursors are ${example}`,
  );
}

/** The kinds of cursor the channel `node` has: from its kind in the tree, or either when unknown. */
function cursorKindsOf(params: { tree: TreeView; node: string }): readonly CursorKind[] {
  const { tree, node } = params;

  if (node === TREE_CHANNEL_NAME || node === USAGE_CHANNEL_NAME) return ['sequence'];

  const found = tree.nodes.find(({ id }) => String(id) === node);

  return found === undefined ? ['sequence', 'byte'] : channelCursorKinds(found.kind);
}

/** `--session` is for the old stream form: a conversation of channels names a node instead. */
export function refuseSession(options: ReplayOptions): void {
  if (options.session === undefined) return;

  throw new ReplayOptionError(
    '--session is for a conversation stored as an old stream; this one is stored as channels: use --node <id>',
  );
}

/**
 * The channel `options.node` names, or none when no node is named. Throws `ReplayOptionError`
 * listing the channels there are for one the conversation does not have.
 */
export function chosenChannel(params: {
  options: ReplayOptions;
  tree: TreeView;
  files: readonly ChannelFile[];
}): string | undefined {
  const { options, tree, files } = params;
  const known = selectableChannels({ tree, files });

  if (options.node === undefined || known.includes(options.node)) return options.node;

  throw new ReplayOptionError(
    `No node "${plainTerminalText(options.node)}" in this conversation: it has ${known.map((id) => plainTerminalText(id)).join(', ')}`,
  );
}

/**
 * The channel files to read: the one `node` names; else, for `--json`, every channel, in the
 * order they were written; else what the chat shows, the tree and the main agent's channels (an
 * agent with no parent: the one a reopened conversation has now and the ones it had before), by
 * the tree as it ends. A sub-agent's or a command's channel is a `--node` away.
 */
export function channelsToRead(params: {
  files: readonly ChannelFile[];
  tree: TreeView;
  node: string | undefined;
  json: boolean;
}): ChannelFile[] {
  const { files, tree, node, json } = params;

  if (node !== undefined) return files.filter(({ channel }) => channel === node);

  if (json) return [...files];

  const main = new Set<string>([TREE_CHANNEL_NAME, ...mainLineageOf(tree)]);

  return files.filter(({ channel }) => main.has(channel));
}

/**
 * Which entries `--from` leaves out: those of `node`'s channel before the cursor (an entry whose
 * cursor counts something else is left out too: `checkFromFits` has said what fits, and an unknown
 * node is the only place this can happen). With no `--from` nothing is left out. Never throws.
 */
export function skippedByFrom(params: {
  node: string | undefined;
  from: string | undefined;
}): (entry: ReplayEntry) => boolean {
  const { node, from } = params;

  if (node === undefined || from === undefined) return () => false;

  return (entry) => {
    if (entry.channel !== node) return false;

    if (cursorKind(entry.cursor) !== cursorKind(from)) return true;

    return cursorNumber(entry.cursor) < cursorNumber(from);
  };
}
