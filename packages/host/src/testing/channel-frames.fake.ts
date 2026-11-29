import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { Conversations } from '../conversations/conversations.service.js';
import { requestOf } from './subscription-world.fake.js';

/** Test-only: a subscription to `channel` of conversation `id` from `from`. */
export const subscribeTo = (ask: {
  conversations: Conversations;
  id: ConversationId;
  channel: string;
  from: string;
}) => ask.conversations.subscribe({ id: ask.id, request: requestOf(ask.channel, ask.from) });

/**
 * Test-only: what a subscription from `from` sends of the channel, up to what is stored now: a live
 * channel does not end, so the conversation is closed after it was asked for.
 */
export async function heardFrom(ask: Parameters<typeof subscribeTo>[0]) {
  const subscription = await subscribeTo(ask);
  const frames: SubscribeFrame[] = [];
  const reading = (async () => {
    for await (const frame of subscription.frames()) frames.push(frame);
  })();

  await ask.conversations.close(ask.id);
  await reading;

  return frames;
}

/**
 * Test-only: the frames of a subscription from `from`, until its channel ends or `last` says a
 * frame is the last one wanted; the subscription is closed after. `last` sees each frame as it
 * arrives, so a test can act on one (let a paused model go on) while it reads.
 */
export async function framesUntil(
  ask: Parameters<typeof subscribeTo>[0] & { last?: (frame: SubscribeFrame) => boolean },
) {
  const subscription = await subscribeTo(ask);
  const frames: SubscribeFrame[] = [];

  for await (const frame of subscription.frames()) {
    frames.push(frame);

    if (frame.type === 'end' || ask.last?.(frame)) break;
  }

  subscription.close();

  return frames;
}
