import type { createClient } from '@sheavly/client/client/client.helper';
import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import type { Item } from '@sheavly/protocol/item/item.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import { readChannels } from './channel-reader.fake.js';
import type { ChannelReader, Heard } from './testing.types.js';

/** Test-only: whether `heard` is the main agent's `done`, where one of its runs ends. */
export function endsMainRun(heard: Heard): boolean {
  return (
    heard.kind === 'entry' &&
    heard.entry.type === 'event' &&
    heard.entry.event.type === 'done' &&
    isMainSession(heard.entry.event.session)
  );
}

/** Test-only: the completed item `heard` is an entry of, in an agent's channel. */
export function itemOf(heard: Heard): Item | undefined {
  return heard.kind === 'entry' && heard.entry.type === 'item' ? heard.entry.item : undefined;
}

/** Test-only: whether `heard` says a tool call has started (what the old stream called `tool_call_started`). */
export function startsToolCall(heard: Heard): boolean {
  return (
    heard.kind === 'live' &&
    heard.frame.event.type === 'item_started' &&
    heard.frame.event.kind === 'tool_call'
  );
}

/** Test-only: whether `heard` is where the main agent's run for the prompt `messageId` begins. */
function startsRunOf(params: { heard: Heard; messageId: MessageId }): boolean {
  const { heard, messageId } = params;

  return (
    heard.kind === 'entry' &&
    heard.entry.type === 'run_started' &&
    heard.entry.messageId === messageId
  );
}

/**
 * Test-only: what `reader` hears from index `from` until `matches` says to stop, that one
 * included. Rejects when the reader fails or is stopped first.
 */
export async function heardUntil(params: {
  reader: ChannelReader;
  from?: number;
  matches: (heard: Heard) => boolean;
}): Promise<Heard[]> {
  const { reader, matches } = params;
  const found: Heard[] = [];

  for (let index = params.from ?? 0; ; index += 1) {
    const heard = await reader.at(index);

    found.push(heard);
    if (matches(heard)) return found;
  }
}

/**
 * Test-only: the id of conversation `id`'s main agent, the first node its tree opened, for a test
 * that names the agent's channel in a subscription of its own.
 */
export async function mainAgentOf(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
}): Promise<NodeId> {
  const reader = await readChannels(params);

  try {
    for (let index = 0; ; index += 1) {
      const heard = await reader.at(index);

      if (heard.kind === 'entry' && heard.entry.type === 'node_opened') return heard.entry.node.id;
    }
  } finally {
    reader.stop();
  }
}

/** Test-only: the text of the replies (message items) among `heard`, joined in the order heard. */
export function replyText(heard: readonly Heard[]): string {
  return heard
    .flatMap((each) => {
      const item = itemOf(each);

      return item?.kind === 'message' ? [item.text] : [];
    })
    .join('');
}

/**
 * Test-only: sends `text` to conversation `id` through the prompts route, as a client does, and
 * yields what its channels say of the run, as it arrives: from the main agent's `run_started` for
 * that prompt to its `done`. The tree's entries, the node channels' (a sub-agent's included) and
 * the live frames come in the order they arrived, which is each channel's own order and no order
 * between channels. The channels are followed from before the send, so no entry of the run is
 * missed. A refusal of the send throws.
 */
export async function* runOnChannels(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  text: string;
  attachments?: AttachmentInput[];
}): AsyncGenerator<Heard> {
  const { client, id, text, attachments } = params;
  const reader = await readChannels({ client, id });

  try {
    const { messageId } = await client.call('sendPrompt', {
      id,
      body: { text, ...(attachments && { attachments }) },
    });
    const before = await heardUntil({
      reader,
      matches: (heard) => startsRunOf({ heard, messageId }),
    });

    for (let index = before.length - 1; ; index += 1) {
      const heard = await reader.at(index);

      yield heard;
      if (endsMainRun(heard)) return;
    }
  } finally {
    reader.stop();
  }
}

/** Test-only: everything `runOnChannels` yields for the prompt, once its run has ended. */
export async function ranPrompt(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  text: string;
  attachments?: AttachmentInput[];
}): Promise<Heard[]> {
  const heard: Heard[] = [];

  for await (const each of runOnChannels(params)) heard.push(each);

  return heard;
}
