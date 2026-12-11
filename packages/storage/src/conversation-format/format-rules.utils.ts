import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import {
  AGENTS_FOLDER,
  CHANNEL_LOG_SUFFIX,
  CHANNELS_FOLDER,
  HISTORY_LOG_FILE,
  INDEX_FILE,
  STREAM_FILE,
} from '../conversation-store/conversation-store.constants.js';
import type { FormatEvidence } from './format-upgrade.types.js';

/** Whether the folder holds a channel's log: a `<channel>.jsonl` file inside its `channels` folder. */
function hasChannelLog({ names }: FormatEvidence): boolean {
  const prefix = `${CHANNELS_FOLDER}/`;

  return [...names].some((name) => name.startsWith(prefix) && name.endsWith(CHANNEL_LOG_SUFFIX));
}

/**
 * Whether a conversation with no version file is stored as a stream only: it has a `stream.jsonl`
 * and no channel. Names are all the evidence reads, so a stream with no entry counts here, and the
 * step does not apply to it: it stays at version 0 and costs a listing and one read at each access. A `history.json` alone (the oldest form, with no stream) is not
 * a conversation the migration has ever acted on, so it is not this form; one beside a stream is,
 * and the step reads its messages. A conversation that has channels is never this form, whatever
 * else it holds: a migrated one keeps its `stream.jsonl`.
 */
export function isStreamOnly(evidence: FormatEvidence): boolean {
  return evidence.names.has(STREAM_FILE) && !hasChannelLog(evidence);
}

/**
 * Whether a conversation with no version file has a tree channel: the form whose agent channels may
 * still be in the earlier form, which the item model step looks at. Names are all the evidence
 * reads, so the detector never reads a channel's first entry (the step does). Every earlier rule
 * is asked first: a stream with channels and a tree (a migrated one) is this form too.
 */
export function hasTreeChannel(evidence: FormatEvidence): boolean {
  return evidence.names.has(`${CHANNELS_FOLDER}/${TREE_CHANNEL_NAME}${CHANNEL_LOG_SUFFIX}`);
}

/**
 * Whether a conversation with no version file has an `index.json`: after the rules before it, the
 * form whose index the last step looks at. A folder with none has nothing for that step to read,
 * so it is not this form and reads as the latest version.
 */
export function hasIndex(evidence: FormatEvidence): boolean {
  return evidence.names.has(INDEX_FILE);
}

/**
 * Whether a conversation with no version file has a history to look at: a `history.jsonl` or an
 * `agents` folder (the sub-agents' histories). After the rules before it, the form whose histories
 * the last step reads for a notice in an older shape. A folder with none has nothing for that step
 * to read, so it reads as the latest version.
 */
export function hasHistory(evidence: FormatEvidence): boolean {
  return evidence.names.has(HISTORY_LOG_FILE) || evidence.names.has(AGENTS_FOLDER);
}

/**
 * Whether a conversation with no version file has channels, no tree and a `stream.jsonl`: the form
 * that needs its tree built from the stream. The names say it, and the stream is not read: a
 * `stream.jsonl` with no entry counts here, and the step does not apply to it (it stays at version
 * 1 and is asked again at each access, which costs a listing and one read). A conversation with
 * channels and no stream file is the half form no step can repair (nothing to build a tree from):
 * it is not this form, so it reads as the latest version and the step is never asked.
 */
export function isChannelsWithoutTree(evidence: FormatEvidence): boolean {
  return (
    evidence.names.has(STREAM_FILE) &&
    hasChannelLog(evidence) &&
    !evidence.names.has(`${CHANNELS_FOLDER}/${TREE_CHANNEL_NAME}${CHANNEL_LOG_SUFFIX}`)
  );
}
