import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ChannelEndFrame, LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import type { NodeChannelEntry } from '../nodes/nodes.types.js';

/** An entry of the tree channel or of a node's channel: each has `channel`, `cursor`, `at` and its `order` stamp when it has one. */
export type AttachedSource = TreeChannelEntry | NodeChannelEntry;

/**
 * One frame as the reader hears it, before the tree is folded: an entry, what an item says as it
 * happens (`live`, which has no cursor and no stamp) or the end of a channel.
 */
export type HeardFrame =
  | { kind: 'entry'; entry: AttachedSource }
  | { kind: 'live'; frame: LiveFrame }
  | { kind: 'end'; frame: ChannelEndFrame };

/**
 * An entry with the tree before it and after it: the same object for an entry that changes nothing
 * in the tree, which is every entry of a node's channel. It is what the live feed of a chat is told
 * of each tree entry, so the code that places a sub-agent's card needs nothing more.
 */
export type AttachedEntry = { entry: AttachedSource; before: TreeView; after: TreeView };

/** What follows the replay, in the order it came: an entry (with its trees), a live frame or an end. */
export type AttachedEvent =
  | ({ kind: 'entry' } & AttachedEntry)
  | { kind: 'live'; frame: LiveFrame }
  | { kind: 'end'; frame: ChannelEndFrame };

/**
 * Whether the replay is the whole history: when a conversation's history was over what one request
 * may read, the last entries of each channel were read instead, and `notShown` is how many entries
 * came before them (each channel's entries are numbered, so it is known).
 */
export type Truncation = { truncated: false } | { truncated: true; notShown: number };

/**
 * A running conversation read from its start. `replay` is every entry of the tree and of the main
 * agent's lineage, in the order they happened, each with the tree around it; `tree` is the tree
 * after the replay; `earlierMainAgents` is how many of the oldest main agents were left out (none
 * unless the lineage is longer than a request may name); `live` is what follows on the same
 * subscription, read until every channel has ended or the signal aborts.
 */
export type Attached = Truncation & {
  replay: AttachedEntry[];
  tree: TreeView;
  earlierMainAgents: number;
  /** Where to read on from to load what the replay leaves out (`loadEarlier`); empty for a whole history. */
  earlier: EarlierCursors;
  live: AsyncGenerator<AttachedEvent>;
};

/**
 * What a client holds of the history of each channel it replayed from a tail: the cursor of the
 * first entry it has, for a channel that has entries before it. The page before it is what
 * `loadEarlier` reads, and the cursor it gives back is the one the next page is read before.
 */
export type EarlierCursors = ReadonlyMap<string, string>;

/** The main agents a request names, oldest first, and how many older ones it leaves out. */
export type Lineage = { nodes: NodeId[]; earlier: number };
