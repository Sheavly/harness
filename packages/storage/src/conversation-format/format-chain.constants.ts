import {
  CHANNEL_MIGRATION_FILE,
  HISTORY_LOG_FILE,
  INDEX_FILE,
  LEGACY_HISTORY_FILE,
  STREAM_FILE,
} from '../conversation-store/conversation-store.constants.js';
import {
  hasHistory,
  hasIndex,
  hasTreeChannel,
  isChannelsWithoutTree,
  isStreamOnly,
} from './format-rules.utils.js';
import type { DetectionRule } from './format-upgrade.types.js';

/**
 * The rules that place a conversation with no version file, oldest form first: a conversation that
 * a rule matches is in that rule's form, and one that none matches is the latest version. A later
 * step adds the rule for the form before it, from what a conversation's folder holds (the names in
 * `FormatEvidence`: which of `history.json`, `stream.jsonl`, `channels/tree.jsonl` it has), and the
 * first line of a channel when the names are not enough. Today's: a stream and no channel is
 * version 0; a stream, channels and no tree is version 1; a tree is version 2 (its agent channels
 * may still be in the earlier form, which the item model step finds out by reading each one's
 * first entry); every other conversation that has an index (a new empty one, the oldest history
 * alone, and the half form: channels with no tree and no stream, which no step can repair) is
 * version 3, so the last step is asked about its index, which is the one thing an older program may
 * have left in the earlier shape; a folder with no index and a history (`history.jsonl`, or an
 * `agents` folder) is version 4, so the last step is asked about its history, whose notices an older
 * program may have left in the earlier shape; a folder with neither is the latest version, with
 * nothing written for it. The detector reads names only, never the stream, a channel or a history.
 */
export const DETECTION_RULES: readonly DetectionRule[] = [
  { version: 0, matches: isStreamOnly },
  { version: 1, matches: isChannelsWithoutTree },
  { version: 2, matches: hasTreeChannel },
  { version: 3, matches: hasIndex },
  { version: 4, matches: hasHistory },
];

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
 * and the two forms of the main history, and the marker of a cut-short item model replacement,
 * which that step resumes): a failed upgrade is remembered with their size and modification time,
 * so a repaired or replaced one is tried again at once. The `channels` folder is kept apart
 * (`CHANNELS_FOLDER`, read as the sorted channel logs with each one's size and modification time,
 * never the folder's own time: a failed step's temporary logs would move it at every access), so
 * a channel added, removed or rewritten is seen, which is how an ambiguous pair is repaired. The
 * sub-agents' histories are kept apart the same way (`MAX_EVIDENCE_AGENT_HISTORIES`), so a history
 * repaired or replaced is tried again at once.
 */
export const UPGRADE_EVIDENCE_FILES: readonly string[] = [
  CHANNEL_MIGRATION_FILE,
  INDEX_FILE,
  STREAM_FILE,
  HISTORY_LOG_FILE,
  LEGACY_HISTORY_FILE,
];

/**
 * How many of a conversation's sub-agent histories (`agents/<session>.history.jsonl`) the evidence
 * of a failed upgrade lists, each with its size and modification time: one `stat` each at every
 * access of a conversation that is not current. The ones past it are only counted.
 */
export const MAX_EVIDENCE_AGENT_HISTORIES = 500;

/** What a step's name is made of: lowercase words joined by dashes, so it reads in a report and a log. */
export const STEP_NAME = /^[a-z][a-z0-9-]*$/;
