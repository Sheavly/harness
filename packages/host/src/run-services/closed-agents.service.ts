import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ClosedNodeReason } from '@sheavly/runtime/nodes/node-reader.types';
import { MAX_CLOSED_AGENTS } from './idle-agents.constants.js';

type ClosedRecord = { reason: ClosedNodeReason; ownerIds: readonly SessionId[] };

/**
 * Why each sub-agent the host closed was closed, kept in memory for one conversation run and
 * bounded to the newest `MAX_CLOSED_AGENTS`. Nothing is stored: a reopened conversation starts
 * with none, and an id that is not here reads as an ordinary missing node.
 */
export class ClosedAgents {
  readonly #records = new Map<NodeId, ClosedRecord>();

  /**
   * Remembers that `nodeId` was closed for `reason`; `ownerIds` are the sessions that may ask
   * (its owner and the owner's ancestors). Recording an id again makes it the newest, and past the
   * bound the oldest is forgotten.
   */
  record(params: {
    nodeId: NodeId;
    reason: ClosedNodeReason;
    ownerIds: readonly SessionId[];
  }): void {
    const { nodeId, reason, ownerIds } = params;

    this.#records.delete(nodeId);
    this.#records.set(nodeId, { reason, ownerIds: [...ownerIds] });

    if (this.#records.size <= MAX_CLOSED_AGENTS) return;

    const oldest = this.#records.keys().next();

    if (!oldest.done) this.#records.delete(oldest.value);
  }

  /** What was recorded for `nodeId`, or nothing. */
  lookup(nodeId: NodeId): ClosedRecord | undefined {
    return this.#records.get(nodeId);
  }
}
