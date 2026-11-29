import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ChannelEvent } from '../nodes/nodes.types.js';
import { describeEvents } from './item-events.fake.js';
import { conversation } from './stored-conversation.fake.js';

/**
 * Test-only: a conversation whose writer has the item path open (unless `items` is false, as in
 * production), and a follower of its main agent's channel that keeps what it is told in `heard`.
 */
export function itemWorld(params: { items?: boolean } = {}) {
  const made = conversation({ items: params.items ?? true });
  const channel = made.nodeOf(made.main.id);
  const heard: ChannelEvent[] = [];

  made.writer.follow({ channel, listener: (event) => heard.push(event) });

  return { ...made, channel, heard };
}

type ItemWorld = ReturnType<typeof itemWorld>;

/** What publishing needs of a conversation (`conversation`, or an `itemWorld`). */
type Publishing = Pick<ReturnType<typeof conversation>, 'sessions' | 'main'>;

/** Test-only: publishes item `event` as the loop of `session` (the main agent by default) does. */
export function publishItem(params: { world: Publishing; event: ItemEvent; session?: SessionId }) {
  const { world, event, session = world.main.id } = params;

  world.sessions.publishItem({ sessionId: session, event });
}

/** Test-only: publishes each of `events` for the main agent, in order. */
export function publishItems(world: Publishing, events: ItemEvent[]) {
  for (const event of events) publishItem({ world, event });
}

/** Test-only: what the follower was told live, as `describeEvents` lines. */
export const liveLines = (world: ItemWorld) =>
  describeEvents(world.heard.flatMap((event) => (event.type === 'live' ? [event.event] : [])));

/** Test-only: the snapshot of the main agent's channel, as `describeEvents` lines. */
export const openLines = (world: ItemWorld) =>
  describeEvents(world.writer.openItems(world.channel));
