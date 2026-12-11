import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ClosedNodeReason } from '@sheavly/runtime/nodes/node-reader.types';
import type { FORGET_REFUSALS } from './idle-agents.constants.js';

/** Why the never-forget check refused a sub-agent (`FORGET_REFUSALS`). */
export type ForgetRefusal = (typeof FORGET_REFUSALS)[number];

/**
 * Why a sub-agent is being forgotten: its owner's count of idle sub-agents was over its cap, it
 * was idle for too long, or the conversation was short of nodes. It is the runtime's
 * `ClosedNodeReason` (`CLOSED_NODE_REASONS`), the reasons a model may be told, so the two cannot
 * drift; `owner` and `conversation_cap` were removed on purpose, since nothing explains them to a
 * model.
 */
export type ForgetReason = ClosedNodeReason;

/** The answer of the never-forget check. */
export type ForgetCheck = { ok: true } | { ok: false; reason: ForgetRefusal };

/**
 * A sub-agent that was closed: who owned it (its own parent session, the one that started it; for
 * the agent `closeForgettable` was asked to close that is the `ownerId` it was given) and why it
 * was forgotten.
 */
export type ClosedAgent = {
  id: SessionId;
  nodeId: NodeId;
  title: string;
  ownerId: SessionId;
  reason: ForgetReason;
};

/** What `closeForgettable` did: closed the agent and every session under it, or nothing. */
export type CloseOutcome = { closed: ClosedAgent[] } | { refused: ForgetRefusal };
