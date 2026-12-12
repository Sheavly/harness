import { createReadStream } from 'node:fs';
import path from 'node:path';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { assertChannelName } from '@sheavly/core/store/store.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';
import {
  CHANNELS_NAME,
  CHANNEL_LOG_SUFFIX_NAME,
  MAX_CHANNEL_LINE_BYTES,
} from './format-census.constants.js';

/** The error a line that is not a stored entry is read as: damaged, as the store's own reader says it. */
function damaged(): StoreError {
  return new StoreError({
    reason: 'failed',
    message: 'A channel log has a line that is not a stored entry',
    damaged: true,
  });
}

/** `line` as the stored entry it is, or the store's refusal for a line that is not one. */
function entryOf(line: string): ChannelEntry {
  let value: unknown;

  try {
    value = JSON.parse(line);
  } catch (caughtError) {
    // Only a line that is not JSON is damage; any other failure is not this reader's to name.
    if (caughtError instanceof SyntaxError) throw damaged();
    throw caughtError;
  }

  const parsed = storedChannelEntrySchema.safeParse(value);

  if (!parsed.success) throw damaged();

  return parsed.data;
}

/**
 * The entries of channel `channel` of conversation `id`, from its first, as the store reads them
 * but without anything the store keeps beside the log: it opens the file for reading and nothing
 * else, so it writes no index cache. A line with no newline after it (a write cut off) is not an
 * entry. A channel with no log yields nothing, a line over `MAX_CHANNEL_LINE_BYTES` or one that is
 * not a stored entry is damaged (`StoreError`). Stops reading when the caller stops.
 */
export async function* readChannelFromStart(params: {
  conversations: string;
  id: ConversationId;
  channel: string;
}): AsyncGenerator<ChannelEntry> {
  const { conversations, id, channel } = params;

  assertChannelName(channel);

  const file = path.join(conversations, id, CHANNELS_NAME, `${channel}${CHANNEL_LOG_SUFFIX_NAME}`);
  let pending = '';

  try {
    for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
      pending += String(chunk);

      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        yield entryOf(pending.slice(0, end));
        pending = pending.slice(end + 1);
      }

      if (pending.length > MAX_CHANNEL_LINE_BYTES) throw damaged();
    }
  } catch (caughtError) {
    // A channel with no log is no entries; anything else (an unreadable file) is the caller's to see.
    if (isMissingPath(caughtError)) return;
    throw caughtError;
  }
}
