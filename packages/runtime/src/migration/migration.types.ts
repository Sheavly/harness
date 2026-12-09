import type {
  ChannelEntry,
  ChannelMigrations,
  ChannelReplacement,
  ChannelStat,
  UnreadableRecord,
} from '@sheavly/core/store/store.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ChannelPosition } from '../nodes/nodes.types.js';
import type { DROP_REASONS, UNMAPPED_REASONS, UNREADABLE_REASONS } from './migration.constants.js';

/**
 * What `AgentChannelMigration` needs of a store: the channels of a conversation, the log of each
 * to read from its start, and the replacement. `ConversationStore` is one; so is a conversation's
 * files as a format step has them.
 */
export type ChannelMigrationStore = {
  channel(params: { id: ConversationId; channel: string }): {
    read(from: 'start'): AsyncIterable<ChannelEntry>;
  };
  channels(id: ConversationId): Promise<string[]>;
  migrateChannels(id: ConversationId): ChannelMigrations;
};

export type DropReason = (typeof DROP_REASONS)[number];

export type UnmappedReason = (typeof UNMAPPED_REASONS)[number];

export type UnreadableReason = (typeof UNREADABLE_REASONS)[number];

/** Where and why a log could not be read: the position (0-based) of the entry that stopped it. */
export type Unreadable = { reason: UnreadableReason; index: number };

/**
 * What the transform found. It is complete only once the entries were consumed (`complete`):
 * before that the counts and the map are what was read so far.
 */
export type TransformResult = {
  /** True once the whole log was read and every entry of the new one yielded. */
  complete: boolean;
  /** How many entries of the old log were read. */
  read: number;
  /** How many entries of the new log were yielded. */
  written: number;
  /** Old cursor to new cursor, for the cursors named and found only. */
  map: ReadonlyMap<string, string>;
  dropped: Readonly<Record<DropReason, number>>;
  /** The named cursors that are not in `map`, by why. */
  unmapped: Readonly<Record<UnmappedReason, number>>;
  /** Set when the log cannot be read: the entries then ended with a `ChannelUnreadableError`. */
  unreadable: Unreadable | undefined;
};

export type TransformParams = {
  /** The channel's name: the node's id. Every entry must name it. */
  channel: string;
  /** The stored entries, oldest first, read once and never held whole. A stored log is not trusted: each is checked. */
  entries: AsyncIterable<unknown>;
  /** The old cursors the channel's children name as `spawnedAt`: the only ones the map holds. */
  named: ReadonlySet<string>;
  /** Mints the id of a new item. Defaults to a random UUID; a test gives a counter. */
  mintItemId?: () => ItemId;
};

/** The new log, as a stream, and what the transform found. */
export type ChannelTransform = {
  /** The entries of the item form. It may end with a `ChannelUnreadableError`. */
  entries: AsyncIterable<ChannelEntry>;
  /** What was found so far; complete after `entries` ended. */
  result: () => TransformResult;
};

/** A tool call that started and waits for its result. */
export type PendingStart = {
  callId: CallId;
  name: string;
  description: string;
  /** The ordinal of the model call, in its run, that made the call. */
  turn: number;
};

/** A call that left the wait: `size` is that of the result stub that stood for it, none when it never settled. */
export type Flushed = { start: PendingStart; size: number | undefined };

/** Makes the entry of a new item or event once its place, so its cursor, is known. */
export type Draft = (cursor: string) => ChannelEntry;

/** A draft, or the point in the new log where a named old cursor is noted to map to the next entry written. */
export type PlacedStep = Draft | { watch: string };

/**
 * What a stored channel is to the migration, told by its first entry alone: an `agent` of the
 * earlier form (to transform), a `work` channel (a command, a service or any other kind of node of
 * the earlier form) that names a parent, or one `left` alone: already in a named form, no `opened`
 * entry first, an unknown kind of entry, a channel with nothing to move.
 */
export type ChannelRole = 'agent' | 'work' | 'left';

/** A channel and the role its first entry gives it, with the parent position its `spawnedAt` names. */
export type ChannelProfile = {
  channel: string;
  role: ChannelRole;
  parent: ChannelPosition | undefined;
};

/**
 * A channel left in the earlier form, and why: a log the transform cannot read, a read the store
 * failed, or (`parent_unreadable`) a parent, or an ancestor up its `spawnedAt` chain, that is an
 * unreadable agent channel or a chain that loops: migrating it would renumber the link its
 * children keep under them if that ancestor is repaired later. `known_unreadable` is a channel an
 * earlier run found unreadable and that has not changed since (the store's record holds its size
 * and modification time): it is not read again. `linked_unreadable` is a readable channel of a
 * parent/child tree that has an unreadable channel elsewhere (an ancestor, a sibling, a sibling's
 * descendant): migrated alone, its links would be renumbered under the damaged channel's repair.
 */
export type UnreadableChannel = {
  channel: string;
  reason: UnreadableReason | 'store_read' | HeldReason | 'known_unreadable';
};

/** Why a readable channel is held in the earlier form: below an unreadable one, or linked to one. */
export type HeldReason = 'parent_unreadable' | 'linked_unreadable';

/** A readable channel held in the earlier form, with why. */
export type HeldChannel = { channel: string; reason: HeldReason };

/** What `migrateAgentChannels` did: nothing at all when every list is empty and `redone` is false. */
export type ChannelMigrationResult = {
  /** The agent channels now in the item form. */
  migrated: string[];
  /** The channels whose `spawnedAt` was moved to the new cursor of their parent's channel. */
  rewritten: string[];
  /** The channels left in the earlier form because they could not be read. */
  unreadable: UnreadableChannel[];
  /** Entries left out of the migrated channels, by reason, over all of them. */
  dropped: Record<DropReason, number>;
  /** Children whose `spawnedAt` named a cursor the parent's new log does not have, left as they were, by reason. */
  unmapped: Record<UnmappedReason, number>;
  /** An unfinished replacement of an earlier run was run again. */
  redone: boolean;
  /** The channels not read this run because an earlier run found them unreadable and they did not change. */
  skipped: string[];
  /** The earlier run failed as a whole and no channel changed since, so nothing was tried. */
  skippedAfterFailure: boolean;
};

/**
 * What the store remembers of earlier runs, as one run reads it before it reads any channel: the
 * record, and the stat of each channel it looks at.
 */
export type RememberedRuns = {
  record: UnreadableRecord | undefined;
  stats: ChannelStat[];
};

/** What reading a whole agent channel through the transform came to: its result, or why it cannot be read. */
export type MeasuredChannel =
  { unreadable: UnreadableChannel['reason'] } | { unreadable?: undefined; result: TransformResult };

/**
 * Where the channels a migration works on are read from and written: the live logs, or, when an
 * earlier replacement was cut short, the originals it kept.
 */
export type MigrationSource = {
  redo: boolean;
  /** The channels to look at (a node's channel: never the conversation's own). */
  channels: string[];
  /** The entries of `channel` as they were before the migration, oldest first. */
  read: (channel: string) => AsyncIterable<ChannelEntry>;
  replace: (channels: readonly ChannelReplacement[]) => Promise<void>;
};

/** What happened to a child's `spawnedAt`: moved to the new cursor, absent, or left as it was. */
export type SpawnedAtRewrite =
  | { outcome: 'rewritten'; entry: ChannelEntry }
  | { outcome: 'absent' | 'unmapped'; entry: ChannelEntry };
