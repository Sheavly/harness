import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';

/**
 * Says on the child agent's channel which message its run answers, as the main agent's channel
 * does for a prompt (`run_started`, cause `prompt`, with the message's id and text), so a client
 * that follows only this channel reads what the agent was asked. The message is the last of the
 * history the run is seeded with, when it is a user message with an id; the channel only records
 * it, and the model is sent the history. Call it before the loop runs, so the entry comes ahead
 * of every event of the run. Nothing is written when the conversation keeps no channels, or the
 * seed ends otherwise.
 */
export function noteChildRunStarted(params: {
  channels: NodeChannelWriter | undefined;
  registry: SessionRegistry;
  child: SessionRef;
  messages: readonly HistoryMessage[];
}): void {
  const { channels, registry, child, messages } = params;
  const seeded = messages.at(-1);
  const node = registry.nodeIdOf(child.id);

  if (!channels || node === undefined || seeded?.role !== 'user' || seeded.id === undefined) return;

  channels.noteRunStarted({ node, cause: 'prompt', messageId: seeded.id, text: seeded.content });
}
