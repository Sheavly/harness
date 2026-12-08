import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { hostTellingProblems } from './conversations.fake.js';
import { treelessCopyOf } from './restore-stores.fake.js';
import { nativeConversation } from './restore-world.fake.js';

/**
 * Test-only: a conversation with agent channels and no tree (a real one's channels but the tree,
 * its stream and histories), and a host on it that tells what a migration tells.
 */
export async function treelessWorld(world: { crashed?: boolean; nested?: boolean } = {}) {
  const source = await nativeConversation(world);

  await source.conversations.close(source.id);

  const store = await treelessCopyOf({ source: source.store, id: source.id });

  return { id: source.id, store, ...hostTellingProblems(store), source };
}

/** Test-only: every channel of `id` but the tree, whole, as text: what a migration must leave alone. */
export async function channelsOf(params: { store: ConversationStore; id: ConversationId }) {
  const { store, id } = params;
  const names = (await store.channels(id)).filter((channel) => channel !== 'tree').toSorted();

  return JSON.stringify(
    await Promise.all(
      names.map(async (channel) => [channel, await readChannel({ store, id, channel })]),
    ),
  );
}
