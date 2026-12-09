import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { collect } from './collect.fake.js';

/** Test-only: a world with a decorated store over one conversation. */
type AccessibleWorld = {
  id: ConversationId;
  upgrading: Pick<ConversationStore, 'channels' | 'history' | 'channel'>;
};

/**
 * Test-only: the first things a caller does with a conversation (list its channels, read its
 * history, read one channel `channel`), by name, each of which makes it current.
 */
export function firstAccesses(
  channel: string,
): [string, (world: AccessibleWorld) => Promise<unknown>][] {
  return [
    ['channels', async (world) => world.upgrading.channels(world.id)],
    ['history', async (world) => collect(world.upgrading.history({ id: world.id }).read())],
    [
      'a channel',
      async (world) => collect(world.upgrading.channel({ id: world.id, channel }).read()),
    ],
  ];
}
