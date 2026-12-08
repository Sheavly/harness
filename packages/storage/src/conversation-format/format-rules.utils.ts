import {
  CHANNEL_LOG_SUFFIX,
  CHANNELS_FOLDER,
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
