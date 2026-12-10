import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import {
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
} from '@sheavly/protocol/node/node.constants';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { usageChannelEntrySchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';
import type { ReplayEntry } from './replay.types.js';

/** The entry of `channel` that `json` is, in the schema of what that channel holds. */
function typedEntry(params: { json: unknown; channel: string }): ReplayEntry | undefined {
  const { json, channel } = params;

  if (channel === TREE_CHANNEL_NAME) {
    const entry = treeChannelEntrySchema.safeParse(json);

    return entry.success ? entry.data : undefined;
  }

  if (channel === USAGE_CHANNEL_NAME) {
    const entry = usageChannelEntrySchema.safeParse(json);

    return entry.success ? entry.data : undefined;
  }

  if (channel === VIEWS_CHANNEL_NAME) {
    const entry = viewsChannelEntrySchema.safeParse(json);

    return entry.success ? entry.data : undefined;
  }

  const entry = channelEntrySchema.safeParse(json);

  return entry.success ? entry.data : undefined;
}

/** The JSON `text` is, or undefined when it is not JSON. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (caughtError) {
    // Bad JSON is the finding, not a failure: the line is counted, and its text never quoted.
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    return undefined;
  }
}

/**
 * One line of the file of `channel` as an entry of it, or undefined when it is not JSON, not an
 * entry of any channel (`storedChannelEntrySchema`, the one reader of a channel's line), not an
 * entry of this one, or of a type this version does not know. It never throws and never quotes the
 * line, because a stored conversation is private.
 */
export function parseChannelLine(params: {
  text: string;
  channel: string;
}): ReplayEntry | undefined {
  const { text, channel } = params;
  const json = jsonOf(text);
  const stored = storedChannelEntrySchema.safeParse(json);

  if (!stored.success || stored.data.channel !== channel) return undefined;

  return typedEntry({ json, channel });
}

/**
 * One line of a log of several channels (a workbook run's `channels.jsonl`) as the entry it is: the
 * line says its own channel. It is undefined, and never throws or quotes the line, in the cases
 * `parseChannelLine` is, except that no channel is wanted.
 */
export function parseLoggedLine(text: string): ReplayEntry | undefined {
  const json = jsonOf(text);
  const stored = storedChannelEntrySchema.safeParse(json);

  if (!stored.success) return undefined;

  return typedEntry({ json, channel: stored.data.channel });
}
