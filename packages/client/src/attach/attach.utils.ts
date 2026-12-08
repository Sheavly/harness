import {
  compareEntryOrder,
  cursorKind,
  cursorNumber,
} from '@sheavly/protocol/channel/channel.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { RefusedError } from '../errors/client.errors.js';
import { foldTreeEntry } from '../tree/tree-fold.utils.js';
import { MAX_LINEAGE_CHANNELS } from './attach.constants.js';
import type {
  AttachedEntry,
  AttachedSource,
  EarlierCursors,
  HeardFrame,
  Lineage,
  Truncation,
} from './attach.types.js';

/** Whether `entry` is of the tree channel, which the tree is folded from. */
function isTreeEntry(entry: AttachedSource): entry is TreeChannelEntry {
  return entry.channel === TREE_CHANNEL_NAME;
}

/**
 * The main agents of `tree`, oldest first: every agent with no parent, the one a reopened
 * conversation has now and the earlier ones it made (each reopen makes a new node and closes the
 * old one `lost`). The registry lists nodes in the order they were created. A request may name at
 * most `MAX_LINEAGE_CHANNELS`, so past that the newest are kept and `earlier` counts the others.
 * It relies on the tree listing ended main agents (the snapshot keeps the `lost` ones): a main
 * agent the registry has dropped from the tree is not replayed.
 */
export function lineageOf(tree: TreeView): Lineage {
  const main = tree.nodes
    .filter((node) => node.kind === 'agent' && node.parent === undefined)
    .map(({ id }) => id);

  return {
    nodes: main.slice(-MAX_LINEAGE_CHANNELS),
    earlier: Math.max(0, main.length - MAX_LINEAGE_CHANNELS),
  };
}

/**
 * The entry `frame` is, of the tree or of a node's channel, or none: a frame of another type, an
 * entry of another channel family (usage, views) or one that is not the channel's entry.
 */
export function entryOf(frame: SubscribeFrame): AttachedSource | undefined {
  if (frame.channel === TREE_CHANNEL_NAME) {
    const entry = treeChannelEntrySchema.safeParse(frame);

    return entry.success ? entry.data : undefined;
  }

  const entry = channelEntrySchema.safeParse(frame);

  return entry.success ? entry.data : undefined;
}

/** What the reader hears in `frame`, or none for a frame that is neither an entry, a live frame nor an end. */
export function heardOf(frame: SubscribeFrame): HeardFrame | undefined {
  if (frame.type === 'live') return { kind: 'live', frame };

  if (frame.type === 'end') return { kind: 'end', frame };

  const entry = entryOf(frame);

  return entry === undefined ? undefined : { kind: 'entry', entry };
}

/** `entry` with the tree before it and after it, which only an entry of the tree channel changes. */
export function foldEntry(params: { tree: TreeView; entry: AttachedSource }): AttachedEntry {
  const { tree, entry } = params;

  if (!isTreeEntry(entry)) return { entry, before: tree, after: tree };

  return { entry, before: tree, after: foldTreeEntry({ tree, entry }) };
}

/**
 * `entries` in the order they happened (`compareEntryOrder`: an entry with no stamp is the oldest,
 * then `at`, channel and cursor), each with the tree folded up to and including it, from `tree`.
 * The sort is stable, so entries that tie on all of it keep the order they came in.
 *
 * `settledAt` is the tree channel's cursor that `tree` already includes (a snapshot's): a tree
 * entry at or before it is history to draw but is not folded again, so its `before` and `after`
 * are the tree as it is, and a node the snapshot shows closed is never shown open. Cursors compare
 * by their number.
 */
export function mergeReplayed(params: {
  entries: AttachedSource[];
  tree: TreeView;
  settledAt?: string | undefined;
}): {
  replay: AttachedEntry[];
  tree: TreeView;
} {
  const replay: AttachedEntry[] = [];
  let { tree } = params;
  const settled = params.settledAt === undefined ? -1 : cursorNumber(params.settledAt);

  for (const entry of params.entries.toSorted((a, b) => compareEntryOrder({ a, b }))) {
    const folded =
      isTreeEntry(entry) && cursorNumber(entry.cursor) <= settled
        ? { entry, before: tree, after: tree }
        : foldEntry({ tree, entry });

    replay.push(folded);
    tree = folded.after;
  }

  return { replay, tree };
}

/**
 * `held` without the `live` frames of an item that a completed `item` entry of `entries` already
 * says: a delta drawn after its item is complete would be stale. A live frame carries its item's id
 * (`itemId`) and the entry the same id (`item.id`), so the frames of an item still open at the end
 * of the replay stay, with the ends, in the order they came.
 */
export function withoutCompletedItems(params: {
  held: readonly HeardFrame[];
  entries: readonly AttachedSource[];
}): HeardFrame[] {
  const completed = new Set<string>();

  for (const entry of params.entries) {
    if (entry.type === 'item') completed.add(entry.item.id);
  }

  return params.held.filter(
    (heard) => heard.kind !== 'live' || !completed.has(heard.frame.event.itemId),
  );
}

/**
 * Where each channel of `entries` can be read on from, towards its start: the cursor of the first
 * entry it has, for a channel with entries before it (its entries are numbered from 0).
 */
export function earlierCursorsOf(entries: readonly AttachedSource[]): EarlierCursors {
  const firstOf = new Map<string, string>();

  for (const { channel, cursor } of entries) {
    const first = firstOf.get(channel);

    if (cursorKind(cursor) !== 'sequence') continue;

    if (first === undefined || cursorNumber(cursor) < cursorNumber(first)) {
      firstOf.set(channel, cursor);
    }
  }

  return new Map([...firstOf].filter(([, cursor]) => cursorNumber(cursor) > 0));
}

/**
 * Whether the server refused a request for reading more history than one request may. The host
 * uses `bad_request` for other refusals too (a tail or a page over the limit, a wrong cursor kind,
 * an invalid request), but the client builds a well-formed request itself, so another `bad_request`
 * fails the smaller request as well and is thrown from it: nothing is hidden.
 */
export const isOverReadBound = (error: unknown) =>
  error instanceof RefusedError && error.code === 'bad_request';

/**
 * Whether `entries` (a tail of each channel) leave out earlier ones, and how many: each channel's
 * entries are numbered from 0, so the first one a channel gave is preceded by as many as its number.
 */
export function truncationOf(entries: readonly AttachedSource[]): Truncation {
  const firstOf = new Map<string, number>();

  for (const { channel, cursor } of entries) {
    if (!firstOf.has(channel) && cursorKind(cursor) === 'sequence') {
      firstOf.set(channel, cursorNumber(cursor));
    }
  }

  const notShown = [...firstOf.values()].reduce((sum, number) => sum + number, 0);

  return notShown > 0 ? { truncated: true, notShown } : { truncated: false };
}
