import type { ConversationChannels } from '@sheavly/runtime/nodes/conversation-channels.service';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ChannelName } from '@sheavly/protocol/subscription/subscription.types';
import type { HeldBytes } from './held-bytes.service.js';
import { readOutputSelection } from './output-selection.helper.js';
import { readSelection, snapshotSelection } from './subscription-read.helper.js';
import type { OutputSource, ResolvedChannel, Selection } from './subscriptions.types.js';

/**
 * What the channel starts with: the conversation channel's view as it stands, the output store's
 * history for a command that kept its output, or the log's entries.
 */
export function selectHistory(params: {
  resolved: ResolvedChannel;
  conversation: ConversationChannels | undefined;
  output: OutputSource | undefined;
  budget: { left: number };
  pool: HeldBytes;
  signal?: AbortSignal | undefined;
}): Promise<Selection> {
  const { resolved, conversation, output, budget, pool, signal } = params;
  const { channel, log, from, kind } = resolved;

  if (from === 'snapshot') {
    return snapshotSelection({ channel: conversation?.get(channel), name: channel });
  }

  if (resolved.output && output) {
    return readOutputSelection({
      channel,
      log,
      from,
      ref: resolved.output,
      outputs: output.reader,
      budget,
      pool,
      signal,
    });
  }

  return readSelection({ log, from, kind, budget, pool, signal });
}

/**
 * Whether the writer of `channel` may still write it: a node's channel's (`writer`), or the
 * conversation channel's own. A channel nothing writes to will never get another entry.
 */
export function isWritten(params: {
  channel: ChannelName;
  writer: NodeChannelWriter | undefined;
  conversation: ConversationChannels | undefined;
}): boolean {
  const { channel, writer, conversation } = params;

  if (isConversationChannel(channel)) return conversation?.get(channel)?.writing() === true;

  return writer?.writing(channel) === true;
}
