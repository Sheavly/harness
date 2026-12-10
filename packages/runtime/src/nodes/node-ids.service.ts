import type { ConversationStore } from '@sheavly/core/store/store.types';
import { counterOfNodeId, nodeIdTextFor } from '@sheavly/protocol/node/node-id.utils';
import { MAX_NODE_COUNTER } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { NodeError } from '../errors/nodes.errors.js';
import { readHighestNodeNumber } from './node-ids.helper.js';

/**
 * One conversation's node ids: a counter that only goes up, so the id of a node is never taken
 * again, whether the node was released or belonged to the life the conversation had before it was
 * reopened. It is one integer in memory; a reopened conversation makes it from what it stored
 * (`NodeIds.readStored`), as `ConversationOrder` does for the write order. The registry asks for the
 * next id, and spends the number only once it has accepted the node, so a refused start leaves no
 * number that would read as released.
 */
export class NodeIds {
  #issued: number;

  /**
   * `issuedUpTo` is the number of the last node opened before: 0 for a new conversation. Throws
   * `NodeError` (`invalid_counter`) for a number that is not whole or is negative, which would mint
   * an id that cannot be read back.
   */
  constructor(issuedUpTo = 0) {
    if (!Number.isSafeInteger(issuedUpTo) || issuedUpTo < 0) {
      throw new NodeError({
        reason: 'invalid_counter',
        message: 'A node counter starts from a whole number, 0 or more',
      });
    }

    this.#issued = issuedUpTo;
  }

  /**
   * The counter of conversation `id` being reopened: it goes on past the highest node number its
   * stored channels and `known` (the ids its tree channel holds) name (`readHighestNodeNumber`).
   * Call it before any node is opened, since the stored channels are the previous process's.
   */
  static async readStored(params: {
    store: Pick<ConversationStore, 'channels'>;
    id: ConversationId;
    known?: Iterable<string> | undefined;
  }): Promise<NodeIds> {
    return new NodeIds(await readHighestNodeNumber(params));
  }

  /**
   * The id the next node of `kind` has. It stays the next until `spend`. Throws `NodeError`
   * (`ids_exhausted`) when the counter has no number left that an id can hold and be read back
   * (`MAX_NODE_COUNTER`): a number past it would not be counted when the conversation is reopened,
   * and could be given again over the channel it names.
   */
  next(kind: string): NodeId {
    const counter = this.#issued + 1;

    if (counter > MAX_NODE_COUNTER) {
      throw new NodeError({
        reason: 'ids_exhausted',
        message: 'This conversation has no node numbers left: start a new conversation',
      });
    }

    return nodeIdSchema.parse(nodeIdTextFor({ kind, counter }));
  }

  /**
   * Accepts `id`, the id a stored node had, for a node put back as it was: no number is spent,
   * since the counter went past it when it was read from the store. Throws `NodeError`
   * (`invalid_node_id`) for an id that is not of the counter form, does not carry the letter of the
   * node's `kind` (an agent's is `a`), or whose number this counter has not issued, which a node of
   * this life could be given again.
   */
  adopt(params: { id: NodeId; kind: string }): NodeId {
    const { id, kind } = params;
    const counter = counterOfNodeId(id);

    if (
      counter === undefined ||
      counter > this.#issued ||
      nodeIdTextFor({ kind, counter }) !== id
    ) {
      throw new NodeError({
        reason: 'invalid_node_id',
        nodeId: id,
        message: `Node ${id} cannot be put back: this conversation's counter has not issued it`,
      });
    }

    return id;
  }

  /** Records that the node `next` named was opened. */
  spend(): void {
    this.#issued += 1;
  }

  /**
   * Whether `id` names a node that is gone: its number has been issued and none of the `live` nodes
   * has it. The letter is for a reader, so a live node of that number under another letter is
   * still the one. An id of any other form (a stored UUID, a name) was never issued here.
   */
  isReleased(params: { id: NodeId; live: Iterable<NodeId> }): boolean {
    const counter = counterOfNodeId(params.id);

    if (counter === undefined || counter > this.#issued) return false;

    for (const live of params.live) {
      if (counterOfNodeId(live) === counter) return false;
    }

    return true;
  }
}
