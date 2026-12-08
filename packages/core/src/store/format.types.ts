import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ChannelMigrations, NewChannel } from './store.types.js';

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
 * and its own check of the result refused it.
 */
export type FormatReason =
  'newer_version' | 'unreadable_version_file' | 'upgrade_failed' | 'step_check_failed';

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
  /** The names of the channels the conversation has. */
  channels(): Promise<string[]>;
  /** `ConversationStore.createChannels` for this conversation. */
  createChannels(channels: readonly NewChannel[]): Promise<{ created: boolean }>;
  /** `ConversationStore.addChannel` for this conversation. */
  addChannel(channel: NewChannel): Promise<{ created: boolean }>;
  /** `ConversationStore.migrateChannels` for this conversation. */
  migrateChannels(): ChannelMigrations;
};

/** What a step is told about the run it is part of: the conversation, and a way to report counts. */
export type StepContext = {
  readonly id: ConversationId;
  /** Tells how many units of work (entries, channels) are done so far: a count, never content. */
  progress(done: number): void;
};

/**
 * One change of the stored form, from version `from` to `to` (always `from + 1`). `run` must be
 * idempotent and leave the conversation either as it was or whole in the new form: it may be cut
 * short at any point and is run again from the start. `verify` reads the result and says whether
 * it is the new form; the runner moves the conversation's version only after `run` has finished
 * and `verify` agrees, so the stored version is never ahead of the data. A step holds its own copy
 * of every schema it reads and writes and imports nothing that changes with the code.
 */
export type FormatStep = {
  /** A stable name for the step, used in reports: a plain identifier, never changed. */
  readonly name: string;
  readonly from: FormatVersion;
  readonly to: FormatVersion;
  run(params: { files: ConversationFiles; context: StepContext }): Promise<void>;
  verify(files: ConversationFiles): Promise<boolean>;
};
