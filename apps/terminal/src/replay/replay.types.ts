import type { z } from 'zod';
import type { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import type { UsageChannelEntry, UsageFigures } from '@sheavly/protocol/usage/usage.types';
import type { ViewsChannelEntry } from '@sheavly/protocol/views/views.types';
import type { Write } from '../render/render.types.js';
import type { ViewsDrawer } from './replay-views.types.js';

/** An entry of a node's own channel, as `channelEntrySchema` reads it. */
export type StoredNodeEntry = z.infer<typeof channelEntrySchema>;

/**
 * One line of a channel's file, read: an entry of the tree, of the usage channel, of the views
 * channel or of a node.
 */
export type ReplayEntry =
  TreeChannelEntry | StoredNodeEntry | UsageChannelEntry | ViewsChannelEntry;

/**
 * One line of a file: its 1-based number, its text, and whether a newline ended it. A line longer
 * than `MAX_CHANNEL_LINE_CHARS` is not kept: it has `tooLong` and no text.
 */
export type FileLine = { number: number; text: string; terminated: boolean; tooLong: boolean };

/**
 * Reads up to `length` bytes of `file` from `position`, none at its end, opening the file for that
 * read and closing it before it returns. A test passes its own to count how many are open at once.
 */
export type ReadChunk = (params: {
  file: string;
  position: number;
  length: number;
}) => Promise<Buffer>;

/** An entry with the tree before it and after it, as the live attach tells each entry. */
export type FoldedEntry = { entry: ReplayEntry; before: TreeView; after: TreeView };

/** What a loop over the folded entries needs: where to write, how to wait for a slow reader, and when to stop. */
export type EntryLoop = {
  folded: AsyncIterable<FoldedEntry>;
  /** Draws the entries of the views channel; without it they draw nothing. */
  views?: ViewsDrawer;
  write: Write;
  drained: () => Promise<void>;
  gone: () => boolean;
};

/** A channel's log in a conversation's `channels/` folder: its name and where its file is. */
export type ChannelFile = { channel: string; file: string };

/**
 * What was wrong with a channel's file, filled in as its entries are read, so it is whole once
 * they have all been read. `invalidLines` are the first 1-based numbers of lines that were not an
 * entry of this channel (`MAX_REPORTED_INVALID_LINES`), and `invalidLineCount` how many there
 * were; their text is never kept, since a stored conversation is private.
 */
export type ChannelDamage = {
  /** The last line had no terminator after it, as a crash leaves it; it was not read. */
  truncatedLastLine: boolean;
  invalidLines: number[];
  invalidLineCount: number;
  /**
   * How many entries compare before the entry of this channel that came before them
   * (`compareEntryOrder`): the file is not in write order within itself, so the merge, which
   * relies on that, may put its entries in a different order from the live attach's sort.
   */
  outOfOrder: number;
};

/** A channel opened for reading: its entries, one at a time, and its damage as far as read. */
export type OpenChannel = ChannelFile & {
  entries: AsyncGenerator<ReplayEntry>;
  damage: ChannelDamage;
};

/** Where replay writes: `write`, and the error that stopped the output (not a reader leaving). */
export type ReplayOutput = {
  write: Write;
  /**
   * The first error of the output that is not its reader having gone, or `undefined`, once what
   * was written has reached the output.
   */
  failure: () => Promise<Error | undefined>;
  /**
   * Resolves once the output can take more: at once unless it holds what it has not yet passed on,
   * so a replay of a long channel waits for a slow reader instead of keeping the rest in memory.
   */
  drained: () => Promise<void>;
  /** Whether the output stopped taking writes (its reader left, or it failed): read no more. */
  gone: () => boolean;
};

/**
 * What the replay command line asks for. Whether a `from` fits the channel `node` names depends on
 * what the folder holds, so both are kept as written.
 */
export type ReplayOptions = {
  /** A folder, or a workbook run by id, number or `last`. */
  target: string;
  json: boolean;
  summary: boolean;
  /** A cursor (`s40`) of the channel `node` names. */
  from?: string;
  /** One node's channel, by the id the tree holds (or `tree`, `usage`, `views`). */
  node?: string;
  /** Draw each change of a view where it happened, instead of each view once at its last state. */
  step?: true;
};

/** A cursor that does not follow the one before it in its channel: `after` was followed by `next`. */
export type CursorGap = { channel: string; after: string; next: string };

/** What one channel's file holds: its entries, by `type`, where they run from and to, and whether it ended. */
export type ChannelReport = {
  channel: string;
  entries: number;
  kinds: Record<string, number>;
  firstCursor?: string;
  lastCursor?: string;
  /** Its `closed` entry is there: the node (or the conversation) ended and the channel with it. */
  closed: boolean;
  /** Entries that came before the one before them in this file (`ChannelDamage.outOfOrder`). */
  outOfOrder: number;
};

/** A node as the tree, folded from its channel, last left it. */
export type NodeRow = {
  id: NodeId;
  kind: string;
  parent?: NodeId;
  state: TreeView['nodes'][number]['state'];
  title: string;
  /** How an agent's last run ended. */
  lastOutcome?: RunOutcome;
};

/** A command or a service as the tree last left it. */
export type TaskRow = {
  id: NodeId;
  command: string;
  status: TreeView['nodes'][number]['state'];
  exitCode?: number | null;
};

/** Lines of one channel's file that were not an entry: the first of them (by number) and how many. */
export type InvalidLines = { channel: string; lines: number[]; count: number };

/**
 * Where the main agent's newest run stands: `none` (it never started one), `open` (a run started
 * and no `done` or `run_failed` came after it: cut off, or still going) or `ended`.
 */
export type MainRunState = 'none' | 'open' | 'ended';

/** What a conversation stored as channels says about itself, for a person debugging it. */
export type ChannelsSummary = {
  source: 'channels';
  /** The title in `index.json`, which a rename changes; the channels only know their nodes' titles. */
  title?: string;
  /**
   * Whether `index.json` was there and read: `unreadable` is not JSON, no title, or not a plain
   * file (a link); `too large` is over `MAX_INDEX_BYTES`, and is not read.
   */
  index: 'read' | 'missing' | 'unreadable' | 'too large';
  /** Every entry of every channel that was read. */
  entries: number;
  /** How many entries of each `type`, over all channels, in the order first seen. */
  kinds: Record<string, number>;
  channels: ChannelReport[];
  nodes: NodeRow[];
  tasks: TaskRow[];
  gaps: CursorGap[];
  /** The channels whose last line is cut off, as a crash leaves it. */
  truncatedLastLine: string[];
  invalidLines: InvalidLines[];
  run: MainRunState;
  /** How the main agent's newest run ended, when it has: its `done`, or `failed` for a `run_failed`. */
  outcome?: RunOutcome;
  /** The conversation's usage as the usage channel last said it. */
  usage?: UsageFigures;
};
