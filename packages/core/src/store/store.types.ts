import type { AttachmentStore } from '../attachment/attachment.types.js';
import type { OutputStore } from '../output/output.types.js';
import type { ChannelHead } from '@sheavly/protocol/channel/channel.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { LegacyStreamEntry } from './legacy-stream.types.js';

/**
 * The stream a conversation stored before the channels (`ConversationStore.legacyStream`), read only: nothing writes one any more, and
 * a conversation made now has none. It is read by the migration to channels, by the reopen of a
 * conversation that has no channels yet and by the tool that compares the two restores, and goes
 * with them. `read` yields the entries from `from` (default 0) on, in `seq` order, and rejects with
 * a `StoreError` when storage fails; a conversation with no stream reads as empty.
 */
export type LegacyStream = {
  read(from?: number): AsyncIterable<LegacyStreamEntry>;
};

/**
 * One session's durable history: an append-only log of entries, each with a permanent `seq`
 * starting at 0 with no gaps. `append` takes the next records in order and rejects with a
 * `StoreError` for any other `seq`, so a lost write can never be hidden by a later one; a crash
 * may keep only the first records of one `append`, never a gap. `read` yields the records from
 * `from` (default 0). Entries are never rewritten or removed.
 */
export type HistoryLog = {
  append(records: readonly HistoryRecord[]): Promise<void>;
  read(from?: number): AsyncIterable<HistoryRecord>;
};

/**
 * One entry of a channel as it is stored: what every entry has (the channel it belongs to, its
 * cursor, its type and when it was written) and whatever else the type holds, among it the
 * conversation's write order stamp (`order`, a whole number from 0, when the writer gave one). The
 * store keeps an entry as it was given and never looks past those four fields, but for `order`,
 * which it refuses when it is not a whole number.
 */
export type ChannelEntry = ChannelHead & { at: number } & Record<string, unknown>;

/**
 * Where a read of a channel starts: its first entry, its last `tail` entries (0 or more; fewer when
 * it has fewer), or the entries after the one with this cursor, so a reader that kept the last
 * cursor it saw gets what it has not.
 */
export type ChannelFrom = 'start' | { tail: number } | { after: string };

/**
 * What a channel holds, said without reading it: how many entries it has, and the newest one (its
 * channel, cursor and type). A channel nothing was written to has none of either. A numbered
 * channel's cursors have no gap, so its newest cursor is `s` and one less than `count`; a byte
 * channel counts its entries, not its bytes, which are in its cursor.
 */
export type ChannelSummary = { count: number; newest: ChannelHead | undefined };

/**
 * One channel's durable log: the entries of a node, or of the conversation's `tree`, in the order
 * they were written, each with the cursor of its channel. A channel is made by its first entry,
 * which is `opened`, and ends with `closed`; between them the cursor goes on from the one before
 * (`channelAppendEntry` is the rule, and every store applies it, writing the entry it returns). A
 * log is append-only: nothing
 * is rewritten or removed until the conversation is deleted. Which entry types a channel holds is
 * the business of whoever writes them, and so is whether its cursors are of the kind its node's
 * kind allows (an agent's are numbered, a command's are bytes): a store checks one kind is kept,
 * not which.
 *
 * `append` rejects with `invalid` for an entry the store could not read back (not the shape of a
 * channel's entry, or over `MAX_CHANNEL_ENTRY_CHARS`), with `out_of_order` for one that cannot
 * come next (a gap, a repeat, a second `opened`, anything after `closed`, another channel's),
 * with `quota` when the channel or its conversation is past a limit, and with `failed` when
 * storage fails. A channel that already holds entries and refused one for a limit takes no more,
 * and a file keeps that across a restart, so a writer cannot leave a log that is missing an entry
 * and goes on (a byte cursor may jump, so nothing else would stop it). A reader is not told: it
 * reads what the channel holds. A failed write may have reached the storage: a retry of the same
 * sequence cursor is `out_of_order`, and one of a byte cursor can store the entry twice, so a
 * writer that retries checks first.
 *
 * `read` rejects with `cursor_out_of_range` for an `after` that is not a cursor or not the cursor
 * of an entry the channel holds, and for a `tail` that is not a whole number from 0 to `MAX_TAIL`
 * (a store keeps that many entries to answer it); a channel nothing was written to reads as empty
 * from `start` or a `tail`. A byte channel's cursor is an offset into its output, which the output
 * store serves, and several entries can share an offset: `after` that cursor starts after the
 * first of them. A log holds only the entries it was given, so a cursor between two of them is
 * not one it can continue from.
 *
 * `head` says what the channel holds (`ChannelSummary`) without reading its entries, at the moment
 * it is asked: an entry appended after is not in it. `read` from a cursor or a tail reads the entries
 * it gives and no more than a bounded few besides, however long the channel is, so a channel that
 * holds weeks of a conversation is not read whole to give its last entries; `start` reads all of it,
 * which is what it asks for. Either rejects with a `StoreError` when storage fails.
 */
export type ChannelLog = {
  append(entry: ChannelEntry): Promise<void>;
  head(): Promise<ChannelSummary>;
  read(from?: ChannelFrom): AsyncIterable<ChannelEntry>;
};

/**
 * What a store keeps of one conversation's channels at most: the bytes of one channel's log, the
 * bytes of all of them, and how many channels there are. A store that has limits takes them in this
 * form; an `append` past one rejects with `quota`. An entry costs its line: its JSON and the line
 * break, so a limit means the same in a file and in memory.
 */
export type ChannelLimits = {
  channelBytes: number;
  conversationBytes: number;
  conversationChannels: number;
};

/** One channel's new log for `ChannelMigrations.replace`: its entries, in order, streamed once. */
export type ChannelReplacement = { channel: string; entries: AsyncIterable<ChannelEntry> };

/** One channel of a new channel set (`ConversationStore.createChannels`): its name and its whole log, streamed once. */
export type NewChannel = { channel: string; entries: AsyncIterable<ChannelEntry> };

/**
 * The one-time, all-or-nothing replacement of some of a conversation's channel logs with new ones,
 * for a format change. The originals are kept, apart from the channels, until the conversation is
 * deleted: a channel with a kept original is one `originals` names. One process serves a
 * conversation, and `replace` runs before that conversation's writers exist (at reopen).
 *
 * `replace` writes every new log whole and checks it as it goes, with the rule an append is held to
 * (`channelAppendEntry`: it opens, its cursors go on without a gap, nothing follows `closed`, no
 * entry is over `MAX_CHANNEL_ENTRY_CHARS`), and a log that breaks it, is not the named channel's or
 * is over the size of a channel is refused (`invalid`, `out_of_order`, `quota`) before the
 * conversation is touched. The channels it does not name are left as they are. An empty `channels`
 * or a name twice (`invalid`), a name that is not a node id or `tree` and a channel that has no log
 * (`failed`) are refused too. A channel whose original is already kept (an earlier replacement finished) is refused with
 * `failed` and nothing is changed, so a finished migration is never run over its own result.
 *
 * A failure before the first original is moved leaves the conversation exactly as it was. A failure
 * after leaves it `unfinished`: the replacement is run again, with the same channels and entries
 * computed again from `readOriginal`, and ends in the same state however often it was cut short.
 * What counts as a channel's original in the middle of one is the log that was there before it
 * began: the kept one when it was moved, the live one when it was not.
 */
export type ChannelMigrations = {
  /** Whether a replacement was begun and not finished, so it has to be run again. */
  unfinished(): Promise<boolean>;
  /**
   * The channels of an unfinished replacement, exactly as it began (the ones a redo is run for and
   * `replace` accepts); empty when none is unfinished. Not the channels of earlier finished ones.
   */
  pending(): Promise<string[]>;
  /**
   * The channels whose original log is held, for reading: those of finished replacements, and
   * those of an unfinished one (whether their original is already moved or not). In no order a
   * caller may rely on. A redo is not run for this set: it is `pending()`.
   */
  originals(): Promise<string[]>;
  /** The entries of `channel`'s original log, oldest first; `failed` for a channel with none held. */
  readOriginal(channel: string): AsyncIterable<ChannelEntry>;
  /** Replaces the logs of the channels given; see the type for what it checks and what it leaves. */
  replace(params: { channels: readonly ChannelReplacement[] }): Promise<void>;
  /**
   * One stat per channel log the conversation has, in no order a caller may rely on: its size in
   * bytes and a modification time that changes whenever the log is appended to or replaced. Two
   * equal stats of one channel mean it was not written in between. Reads no log.
   */
  statChannels(): Promise<ChannelStat[]>;
  /**
   * What `noteUnreadable` last kept, or `undefined` when nothing is kept or what is kept cannot be
   * used (a damaged record is as good as none, so the caller reads the channels and finds out).
   */
  unreadable(): Promise<UnreadableRecord | undefined>;
  /**
   * Keeps `record` with the conversation, replacing what was kept; a record with no channels and
   * no failure removes it. Best effort: a record that cannot be written is not an error, since
   * nothing depends on it, so this does not reject for a failed write.
   */
  noteUnreadable(record: UnreadableRecord): Promise<void>;
};

/** A channel log as `ChannelMigrations.statChannels` finds it. */
export type ChannelStat = { channel: string; size: number; mtimeMs: number };

/**
 * What a migration found it cannot do, kept with the conversation so the next open need not find
 * out again: the agent channels that could not be read, each with the stat it had then, and, when
 * the whole migration failed, why (a reason or an error's name, never a message) and the stats of
 * every channel at that moment. Only an equal stat means the same log. `revision` is the writer's
 * own number for how it judges a channel (a store keeps it as an opaque non-negative integer and
 * gives it back): a reader whose number differs does not trust the record.
 */
export type UnreadableRecord = {
  revision: number;
  channels: ChannelStat[];
  failure?: { reason: string; sizes: ChannelStat[] };
};

/**
 * One JSON document kept with a conversation, for an owner that knows what is in it and keeps its
 * own schema. `load` gives what is stored, `undefined` when nothing is. `update` replaces it with
 * what `change` makes of the current one, one change at a time, so two agents changing it at once
 * never erase each other; `change` returning `undefined` stores nothing. Either rejects with a
 * `StoreError` when storage fails.
 */
export type DocumentStore = {
  load(): Promise<unknown>;
  update(change: (current: unknown) => unknown): Promise<void>;
};

/**
 * What `ConversationStore.makeCurrent` came to, as the format chain reports it: the version the
 * conversation had (`from`) and has (`to`), a whole number from 0, and how many steps ran. `current`
 * is false only when an `optional` step had nothing to do or failed and the chain stopped there (the
 * conversation opens as it is and is asked again at its next access); `skipped` names the optional
 * step that failed, when one did. A step that is not optional and has nothing to do refuses the
 * conversation instead (`not_current`). A store
 * that keeps no versions answers `{ from: 0, to: 0, steps: 0, current: true }`.
 */
export type MadeCurrent = {
  from: number;
  to: number;
  steps: number;
  current: boolean;
  skipped?: string;
};

/**
 * Where a user's past conversations are kept: generic (no workspace, no coding tool), so any
 * harness project can keep its chats. Every method rejects with a `StoreError` when storage fails.
 */
export type ConversationStore = {
  /**
   * Makes conversation `id` current: a store that runs the format chain upgrades its files to the
   * form this code reads (what it does anyway before the first call that reads or writes it) and
   * says what it did; a call on a conversation already current, or not stored, changes nothing and
   * answers `steps: 0`. Rejects with a `ConversationFormatError` for a conversation it refuses for
   * its form (newer than the code, a step that failed, one stuck below the latest version), leaving it as it was, and with a
   * `StoreError` when storage fails.
   */
  makeCurrent(id: ConversationId): Promise<MadeCurrent>;
  /**
   * Conversation `id`'s stream of the earlier form (`LegacyStream`), read only: empty for a
   * conversation made since the channels, and for one not stored. Deleted with the migration.
   */
  legacyStream(id: ConversationId): LegacyStream;
  /**
   * The durable history log of conversation `id`'s main session, or of sub-agent `session`'s when
   * given. `session` is an id the registry made; a store that names a file after it must refuse
   * one that is not safe to use as a name rather than trust it.
   */
  history(params: { id: ConversationId; session?: SessionId | undefined }): HistoryLog;
  /**
   * The user messages of conversation `id`'s main session, as records in the order they were
   * written, for the one-time migration to channels and for nothing else: the migration joins a
   * prompt's text to its run with them. It yields what `history({ id }).read()` holds when the
   * conversation has a `history.jsonl` (its `user` records only), and, for a conversation
   * stored in the oldest form (a single `history.json` holding an array of messages and no
   * `history.jsonl`), the user messages of that array, each with its position in it as `seq`. A
   * message of that form may have no `id`, and a record keeps what the message had. It never
   * changes what `history` yields, so a conversation reopened from the oldest form still starts
   * with no history for the model. A conversation with neither file has none. Rejects with a
   * `StoreError` when a file cannot be read or holds a user message that is not one.
   */
  userMessagesForMigration(id: ConversationId): AsyncIterable<HistoryRecord>;
  /**
   * The stream entries of conversation `id` that the one-time migration to channels reads, in
   * `seq` order, for the migration and for nothing else; deleted with the migration. Every entry
   * it yields is valid as `entries(id).read()` would yield it (the forms older releases wrote
   * included). An entry that is an event the current schema no longer knows, or a
   * `harness_notice` that does not fit it, leaves no state the migration needs and is skipped
   * unjudged; any other entry that is invalid, and a line in the middle that is not JSON, rejects
   * with a `StoreError` that names the line and never what it holds. A cut-off last line is
   * skipped, as `entries(id).read()` does. `onSkipped` is told the label of each skipped entry as
   * it is met: the entry's event type when that is a plain identifier (`[a-z0-9_-]`, 1 to 48
   * characters), else `(other)`, and nothing else of it. Entries are in `seq` order and every line
   * holds the next `seq`, a skipped one included (one with no readable `seq` is not compared): a
   * gap or a repeat rejects with a `StoreError`, as the stream's own reader does. It never changes
   * what `entries` reads or refuses.
   */
  streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncIterable<LegacyStreamEntry>;
  /**
   * The durable log of one channel of conversation `id`: a node's id, or `tree`. The same log for
   * every call with one `id` and `channel`. A store that names a file after `channel` must refuse
   * a name that is not safe to use as one rather than trust it, and the log goes when the
   * conversation is deleted.
   */
  channel(params: { id: ConversationId; channel: string }): ChannelLog;
  /**
   * The names of the channels conversation `id` has stored (a channel exists from its first
   * entry), in no order a caller may rely on. A conversation that stored none, or that is not
   * stored, has none. It is what a reopened conversation looks through to find a channel whose
   * node never closed.
   */
  channels(id: ConversationId): Promise<string[]>;
  /**
   * The replacement of conversation `id`'s channel logs (`ChannelMigrations`). The originals it
   * keeps are not channels: `channels` does not list them, no limit counts them, and they go when
   * the conversation is deleted.
   */
  migrateChannels(id: ConversationId): ChannelMigrations;
  /**
   * Creates every channel of conversation `id` at once, for a conversation that has none (its
   * `channels` is empty), and says whether it did: `created: false` means it already had channels
   * and nothing was changed, so a second call, or a run after one that finished, is a no-op.
   *
   * Each channel's entries are taken one at a time, lazily (a log is never held whole), and held to
   * the rule an append is (`checkedChannelEntries`: `opened` first, cursors without a gap, no entry
   * over `MAX_CHANNEL_ENTRY_CHARS`) and to the limits (`quota`). The set appears whole or not at all:
   * a failure before the commit (an entry that breaks the rule, a limit, an iterable that throws,
   * storage failing) leaves the conversation without channels and every other thing of it as it was,
   * and rejects with a `StoreError` that names channels and counts, never what an entry holds. The
   * commit is one rename; once it has happened the set is never removed. A `failed` after it (the
   * folder sync that follows could not confirm the rename is durable) means the set exists, so a
   * retry answers `created: false`; only a failure before the rename leaves `channels` absent. A set with no channel,
   * a name twice, or a channel with no entry is `invalid`; a name that is not a node id or `tree` is
   * `failed`; a conversation the store has no index entry for is `not_found`.
   *
   * It is for a conversation that is not live: nothing may be appending to its channels meanwhile
   * (the reopen of a conversation, before it is created, is where it runs).
   */
  createChannels(params: {
    id: ConversationId;
    channels: readonly NewChannel[];
  }): Promise<{ created: boolean }>;
  /**
   * Adds one channel to conversation `id`, which may already have others, when `channel` has no
   * log yet, and says whether it did: `created: false` means that log exists and nothing was
   * changed, so a second call is a no-op. No other channel is read or changed.
   *
   * The entries are taken lazily and held to the rule `createChannels` holds them to, and to what
   * room the conversation has left (`quota`). The channel appears whole or not at all: a failure
   * before the commit leaves the conversation as it was, and rejects with a `StoreError` that
   * names the channel and never what an entry holds. The commit is one step that fails when the
   * log exists (a log another process made meanwhile is never replaced: `created: false`), and once
   * it has happened the log is never removed; a `failed` after it (the folder sync that follows) means the
   * log exists, so a retry answers `created: false`. An invalid or unsafe name is refused as
   * `createChannels` refuses it, a conversation the store has no index entry for is `not_found`.
   *
   * It is for a conversation that is not live: nothing may be appending to the channel meanwhile.
   */
  addChannel(params: { id: ConversationId; channel: NewChannel }): Promise<{ created: boolean }>;
  /**
   * Conversation `id`'s shell state (`shell.json`): where its agents work from. The same document
   * for every call with one `id`, so the main session and its sub-agents share it, and kept with
   * the conversation, so it survives a restart and goes when the conversation is deleted.
   */
  shell(id: ConversationId): DocumentStore;
  /**
   * Conversation `id`'s complete command output. Kept with the conversation, so it survives a
   * reopen and goes when the conversation is deleted; another conversation's references are
   * `not_found` in it.
   */
  outputs(id: ConversationId): OutputStore;
  /**
   * Conversation `id`'s attachments: the bytes of the files its messages refer to. Kept with the
   * conversation, so it survives a reopen and goes when the conversation is deleted; another
   * conversation's references are `not_found` in it.
   */
  attachments(id: ConversationId): AttachmentStore;
  /**
   * Conversation `id`'s pending queue (`queue.json`): lines a person queued behind a running
   * prompt. Kept apart from history so it never reaches model input or summaries, and survives a
   * restart; reopening never sends it. Goes when the conversation is deleted.
   */
  queue(id: ConversationId): DocumentStore;
  /** Every stored conversation's index entry, oldest first. */
  list(): Promise<StoredConversation[]>;
  /**
   * Conversation `id`'s index entry, as `list` gives it, or `undefined` when the store has none for
   * it (never kept, not written yet, or deleted). It reads that one conversation and no other, so
   * it costs the same however many are kept: ask it instead of searching `list` for one id.
   */
  get(id: ConversationId): Promise<StoredConversation | undefined>;
  /** Writes `conversation`'s index entry, replacing the one stored for its `id`. */
  writeIndex(conversation: StoredConversation): Promise<void>;
  /**
   * Gives the stored conversation `id` the title `title`, chosen by a person (`titleSource`
   * `user`), and changes nothing else: not its `updatedAt`, not its other files. For a conversation
   * no live keeper writes; a live one's keeper owns its index. Rejects with `not_found` when the
   * store has no index entry for `id`, and `failed` when it cannot write it.
   */
  rename(params: { id: ConversationId; title: string }): Promise<void>;
  /**
   * Removes the conversation, its entries, its history, its sub-agents' histories and its index
   * entry. A conversation not stored is fine.
   */
  delete(id: ConversationId): Promise<void>;
};
