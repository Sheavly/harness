import {
  HISTORY_LOG_FILE,
  INDEX_FILE,
  LEGACY_HISTORY_FILE,
  STREAM_FILE,
} from '../conversation-store/conversation-store.constants.js';
import { isStreamOnly } from './format-rules.utils.js';
import type { DetectionRule } from './format-upgrade.types.js';

/**
 * The rules that place a conversation with no version file, oldest form first: a conversation that
 * a rule matches is in that rule's form, and one that none matches is the latest version. A later
 * step adds the rule for the form before it, from what a conversation's folder holds (the names in
 * `FormatEvidence`: which of `history.json`, `stream.jsonl`, `channels/tree.jsonl` it has), and the
 * first line of a channel when the names are not enough. Today's one: a stream and no channel is
 * version 0; every other conversation without a version file (any that has channels, and a new
 * empty one) is version 1, with nothing written for it.
 */
export const DETECTION_RULES: readonly DetectionRule[] = [{ version: 0, matches: isStreamOnly }];

/** How many conversations' refusals the store remembers having told; the oldest goes first. */
export const MAX_REMEMBERED_REFUSALS = 1000;

/** How many conversations' failed upgrades the runner remembers; the oldest goes first. */
export const MAX_REMEMBERED_FAILED_UPGRADES = 200;

/**
 * How long a failed upgrade is answered from memory while the files it read are unchanged: a
 * failure that was the disk's and not the data's (no space, a read that failed once) is tried again
 * within the minute, and a UI that polls a damaged conversation is not let to re-read its stream at
 * every poll.
 */
export const FAILED_UPGRADE_MEMORY_MS = 60_000;

/**
 * The files of a conversation's folder that a step may read to convert it (the index, the stream
 * and the two forms of the main history): a failed upgrade is remembered with their size and
 * modification time, so a repaired or replaced one is tried again at once.
 */
export const UPGRADE_EVIDENCE_FILES: readonly string[] = [
  INDEX_FILE,
  STREAM_FILE,
  HISTORY_LOG_FILE,
  LEGACY_HISTORY_FILE,
];

/** What a step's name is made of: lowercase words joined by dashes, so it reads in a report and a log. */
export const STEP_NAME = /^[a-z][a-z0-9-]*$/;
