import { now } from '@sheavly/core/clock/clock.helper';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { NodeIds } from '../nodes/node-ids.service.js';
import { treeNodeIdsOf } from '../nodes/node-ids.utils.js';
import { NodeRegistry } from '../nodes/node-registry.service.js';
import { TreeChannelWriter } from '../nodes/tree-channel-writer.service.js';
import { SessionRegistry } from '../sessions/sessions.service.js';
import { conversationId } from './stored-conversation.fake.js';
import type { treeConversation } from './tree-conversation.fake.js';

/**
 * Test-only: a registry that carries on from what `world`'s channels hold, as a reopened
 * conversation does: the writes so far land first, then the tree is read and the sessions and
 * what each last reported are read back from the channels (`readRestoredLog`).
 */
export async function reopenedFromChannels(
  world: Pick<ReturnType<typeof treeConversation>, 'store' | 'writer' | 'tree'>,
) {
  await world.writer.flush();
  await world.tree.flush();

  const resumedTree = await TreeChannelWriter.readStored({
    store: world.store,
    id: conversationId,
  });
  const resume = await SessionRegistry.readRestoredLog({
    store: world.store,
    id: conversationId,
    resumedTree,
  });

  // The counter its store left, as a reopen hands it: a node put back under its id needs it issued.
  const ids = await NodeIds.readStored({
    store: world.store,
    id: conversationId,
    known: treeNodeIdsOf(resumedTree),
  });

  return new SessionRegistry({ resume, nodes: new NodeRegistry({ ids }) });
}

/** Test-only: the id of a conversation stored in the earlier form (a stream, for `readStoredLog`). */
export const legacyConversationId = conversationIdSchema.parse(
  '00000000-0000-4000-8000-0000000000e1',
);

/**
 * Test-only: the stream of the earlier form that `sessions` would have made, as it is made from
 * now on: each update and each event, in the order they happen, numbered from 0, under the user
 * message its session answered. Hand it to `seededLegacy` once the sessions have run.
 */
export function recordLegacyStream(sessions: SessionRegistry): LegacyStreamEntry[] {
  const entries: LegacyStreamEntry[] = [];

  sessions.subscribe((update) => {
    const messageId = sessions.messageOf(update.session.id);

    entries.push({
      seq: entries.length,
      at: now(),
      sessionId: update.session.id,
      ...(messageId && { messageId }),
      kind: 'update',
      update,
    });
  });
  sessions.subscribeRun((record) => {
    if (!('event' in record)) return;

    entries.push({
      seq: entries.length,
      at: record.at,
      sessionId: record.sessionId,
      ...(record.messageId && { messageId: record.messageId }),
      kind: 'event',
      event: record.event,
    });
  });

  return entries;
}

/** Test-only: a memory store whose conversation `legacyConversationId` holds the old stream `entries`. */
export function seededLegacy(entries: readonly LegacyStreamEntry[]) {
  const store = new MemoryConversationStore();

  store.seedStream({ id: legacyConversationId, entries });

  return store;
}
