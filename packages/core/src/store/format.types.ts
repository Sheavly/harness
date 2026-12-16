import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type {
  ChannelEntry,
  ChannelMigrations,
  ConversationStore,
  LegacyStream,
  NewChannel,
} from './store.types.js';

/**
 * The version of the form a conversation is stored in, a whole number from 0. Version 0 is the
 * form conversations had before any version was written, in all the shapes that were tolerated
 * then; every later version is what one `FormatStep` makes of the one before.
 */
export type FormatVersion = number;

/**
 * Why a conversation was refused for its stored form (`ConversationFormatError.format`):
 * `newer_version` its version is newer than this code knows, `unreadable_version_file` the file
 * that holds the version cannot be read or is not what it should be, `upgrade_failed` a step could
 * not finish (the conversation stays at the version it had), `step_check_failed` a step finished
 * and its own check of the result refused it, `not_current` the steps stopped below the latest
 * version because a step that is not `optional` has no input to work on (a damaged or empty
 * stream, a history that is a link): the conversation is refused rather than opened in an old form.
 */
export type FormatReason =
  | 'newer_version'
  | 'unreadable_version_file'
  | 'upgrade_failed'
  | 'step_check_failed'
  | 'not_current';

/** What `ConversationFiles.readJsonDocument` found: nothing, a file it could not use, or its value. */
export type JsonDocument =
  { state: 'missing' } | { state: 'unreadable' } | { state: 'found'; value: unknown };

/**
 * One conversation's files, as a migration step may touch them and nothing else: a step gets this
 * and no path, no other conversation and no store. A `name` is a file of the conversation's own
 * folder or of one folder inside it (`history.jsonl`, `agents/<session>.history.jsonl`), made of
 * lowercase letters, digits, dots, dashes and underscores; any other is refused with a `StoreError`
 * before anything is read or written. Every method rejects with a `StoreError`, whose message names
 * a file and never what it holds.
 */
export type ConversationFiles = {
  readonly id: ConversationId;
  /** Whether the file `name` is there. */
  exists(name: string): Promise<boolean>;
  /**
   * The lines of the file `name` as parsed JSON, oldest first, read as a stream so a long file is
   * never held whole; a file that is not there yields nothing, and a last line cut off by a crash
   * is not read. A step checks each value with its own schema.
   */
  readJsonLines(name: string): AsyncIterable<unknown>;
  /**
   * Replaces the file `name` with `values`, one JSON line each, streamed once: the new file is
   * written beside the old one and moved over it in one rename, so a crash leaves the old file or
   * the new one and never part of either.
   */
  replaceJsonLines(params: { name: string; values: AsyncIterable<unknown> }): Promise<void>;
  /**
   * The names of the regular files in `folder`, one folder of the conversation's own (`agents`),
   * sorted; none when it is not there. Only names: nothing is read.
   */
  listFiles(folder: string): Promise<string[]>;
  /**
   * The lines of the file `name` as text, oldest first, one held at a time so a long file is never
   * held whole; a file that is not there yields nothing. `terminated` is false only for a last line
   * with no newline after it (a write cut off by a crash), which is yielded so a step can tell it
   * from a line that was committed: it is not part of the file's records until a writer trims it
   * at its next open, so a step looks at the terminated lines only. A line past the store's line
   * limit rejects, naming the file and never the line.
   */
  readTextLines(name: string): AsyncIterable<{ text: string; terminated: boolean }>;
  /**
   * Whether `name` is a symbolic link (not followed). `exists` is false for one, so this tells it
   * from a file that is not there: a step leaves a link alone, since a rename over it would replace
   * the link and leave its target as it was.
   */
  isLink(name: string): Promise<boolean>;
  /**
   * Rewrites the file `name` line by line through `change`, which gets a line's text and answers
   * the text it becomes, or `undefined` to keep the line as the bytes it has (a line is never
   * decoded and encoded again unless it changes). The new file is written beside the old one, made
   * durable and renamed over it, so a crash leaves the old file or the whole new one; the old bytes
   * stay as `backup` (a name of the same folders), a second name of the same file when the file
   * system can link and a copy when it cannot, kept when it is there (so it can be older than the
   * file). A last line with no newline (a write cut off) is copied as the bytes it has, without one,
   * and `change` is not asked about it. Rejects, leaving the file as it was, when the file changed
   * while it was being rewritten or is a link, or when neither the link nor the copy can be made.
   */
  rewriteTextLines(params: {
    name: string;
    backup: string;
    change: (text: string) => string | undefined;
  }): Promise<void>;
  /**
   * The file `name` as ONE parsed JSON document (a small file such as `index.json`, read whole):
   * `missing` when it is not there, `unreadable` when it cannot be read or is not JSON (what it
   * holds is never reported: it may hold secrets), else `found` with the value for the step to
   * check with its own schema. A damaged file is an answer, not an error, so a step can leave a
   * conversation it cannot read as it is.
   */
  readJsonDocument(name: string): Promise<JsonDocument>;
  /**
   * Replaces the file `name` with `value` as one JSON document, in the form the store writes its
   * own (two-space indent, a final newline), private to the user: the new file is written beside
   * the old one and moved over it in one rename, so a crash leaves the old file or the new one
   * and never part of either.
   */
  replaceJsonDocument(params: { name: string; value: unknown }): Promise<void>;
  /** The names of the channels the conversation has. */
  channels(): Promise<string[]>;
  /**
   * The entries of channel `channel` from its first, as the store reads them (`ChannelLog.read`):
   * for a step that has to know what a channel opens with; it reads no more than the step asks for.
   */
  readChannel(channel: string): AsyncIterable<ChannelEntry>;
  /** `ConversationStore.legacyStream` for this conversation: the stream by its strict reader. */
  legacyStream(): LegacyStream;
  /** `ConversationStore.createChannels` for this conversation. */
  createChannels(channels: readonly NewChannel[]): Promise<{ created: boolean }>;
  /** `ConversationStore.addChannel` for this conversation. */
  addChannel(channel: NewChannel): Promise<{ created: boolean }>;
  /** `ConversationStore.migrateChannels` for this conversation. */
  migrateChannels(): ChannelMigrations;
  /** The conversation's index entry, none when it has none: what a step needs of its title and model. */
  conversation(): ReturnType<ConversationStore['get']>;
  /**
   * `ConversationStore.streamForMigration` for this conversation: the entries of its `stream.jsonl`
   * as the store's legacy-aware reader yields them, which a step must not read by its own schema
   * until it holds a frozen copy of that one.
   */
  streamForMigration(params?: {
    onSkipped?: ((label: string) => void) | undefined;
  }): ReturnType<ConversationStore['streamForMigration']>;
  /** `ConversationStore.userMessagesForMigration` for this conversation. */
  userMessagesForMigration(): ReturnType<ConversationStore['userMessagesForMigration']>;
};

/**
 * How far a step is, as counts: `done` units of work (entries, channels) of `total` when the step
 * knows it, never content.
 */
export type StepProgress = { done: number; total?: number | undefined };

/** What a step is told about the run it is part of: the conversation, and a way to report counts. */
export type StepContext = {
  readonly id: ConversationId;
  /** Tells how far the step is, as counts. */
  progress(progress: StepProgress): void;
};

/**
 * One change of the stored form, from version `from` to `to` (always `from + 1`). `run` must be
 * idempotent and leave the conversation either as it was or whole in the new form: it may be cut
 * short at any point and is run again from the start. `verify` reads the result and says whether
 * it is the new form; the runner moves the conversation's version only after `run` has finished
 * and `verify` agrees, so the stored version is never ahead of the data. A step holds its own copy
 * of every schema it reads and writes and imports nothing that changes with the code.
 *
 * `applies`, when a step has it, is asked before `run` and says whether there is anything for the
 * step to do now. `false` means the conversation is not in the form the step moves (a stream
 * whose first line is not an entry, say): the runner does not run the step and writes no version
 * file (unless `satisfied`, below, says the work is done). The chain stops there: a step that is
 * not `optional` refuses the conversation (`not_current`, remembered like a failed step while the
 * files are unchanged), an optional one lets it open at the version it had and asks again at the
 * next access. It must be cheap, since it is asked at every access until it says `true`, and it
 * reads no more than it needs to decide. A step without it always applies.
 *
 * `satisfied`, when a step has it, tells the two reasons `applies` can be `false` apart. It is
 * asked only after `applies` said `false`. `true` means the step's work is ALREADY DONE (what the
 * step makes is there, however it came to be): the runner moves the version to `to` without
 * running the step, as it would after a run, and goes on to the next step. `false` (or no
 * `satisfied`) means the INPUT is missing (no index, an empty stream): nothing is written, the
 * version stays, and the chain stops there. A step must never answer `true` for work that is not
 * there, since the version then runs ahead of the data; it must be as cheap as `applies`.
 */
export type FormatStep = {
  /** A stable name for the step, used in reports: a plain identifier, never changed. */
  readonly name: string;
  readonly from: FormatVersion;
  readonly to: FormatVersion;
  /**
   * A failed run or check of an optional step is remembered by the failed-upgrade memory and is
   * not a refusal: the conversation stays at the step's `from` version, opens as it is, and is
   * asked again when the files the steps read change or the memory expires; one content-free event
   * tells it once. Use it only when the older form stays fully readable by the live readers, so
   * that failing to write loses no access. A step without it refuses the conversation when it fails.
   */
  readonly optional?: true;
  /**
   * The step rewrites a file that a writer appends to (a history log). A conversation that was let
   * through un-upgraded (an optional step before this one had nothing to do or failed) is opened as
   * it is stored, so a writer may exist for it from then on: the runner
   * never asks such a step about that conversation again until the process restarts, since a
   * rewrite that renames a new file over the log would lose what the writer appends meanwhile. It
   * also stops the step from reading every such file at every access. Only a step that replaces a
   * file a writer holds open needs it; one that replaces a small document written whole does not.
   */
  readonly rewritesWritableFiles?: true;
  applies?(files: ConversationFiles): Promise<boolean>;
  satisfied?(files: ConversationFiles): Promise<boolean>;
  run(params: { files: ConversationFiles; context: StepContext }): Promise<void>;
  verify(files: ConversationFiles): Promise<boolean>;
};
