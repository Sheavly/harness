import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { counterOfNodeId } from '@sheavly/protocol/node/node-id.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { UNREADABLE_NODE_ID_GUARD } from './nodes.constants.js';

/** The highest node number among `ids`: those that are not of the counter form count for none. */
function highestNumberOf(ids: Iterable<string>): number {
  let highest = 0;

  for (const id of ids) highest = Math.max(highest, counterOfNodeId(id) ?? 0);

  return highest;
}

/**
 * The highest node number a conversation being reopened has used, from what it stored: the names of
 * its channels (a node's channel is named by its id) and `known`, the ids its tree channel holds,
 * which also names the nodes that keep no channel of their own (an extension's). Ids of any other
 * form, a stored UUID and the conversation's own channels, count for none, and a conversation with
 * no such id has used none: 0.
 *
 * A store that cannot list the channels leaves the number unknown, so the result is the highest of
 * `known` and `UNREADABLE_NODE_ID_GUARD` more, and not a number a stored channel may already hold.
 * Throws what is not a `StoreError`.
 */
export async function readHighestNodeNumber(params: {
  store: Pick<ConversationStore, 'channels'>;
  id: ConversationId;
  known?: Iterable<string> | undefined;
}): Promise<number> {
  const { store, id, known = [] } = params;

  try {
    return highestNumberOf([...(await store.channels(id)), ...known]);
  } catch (caughtError) {
    if (!(caughtError instanceof StoreError)) throw caughtError;

    return highestNumberOf(known) + UNREADABLE_NODE_ID_GUARD;
  }
}
