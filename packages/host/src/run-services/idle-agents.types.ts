import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { FORGET_REASONS, FORGET_REFUSALS } from './idle-agents.constants.js';

/** Why the never-forget check refused a sub-agent (`FORGET_REFUSALS`). */
export type ForgetRefusal = (typeof FORGET_REFUSALS)[number];

/** Why a sub-agent is being forgotten (`FORGET_REASONS`). */
export type ForgetReason = (typeof FORGET_REASONS)[number];

/** The answer of the never-forget check. */
export type ForgetCheck = { ok: true } | { ok: false; reason: ForgetRefusal };

/**
 * A sub-agent that was closed: who owned it (its own parent session, the one that started it; for
 * the agent `closeForgettable` was asked to close that is the `ownerId` it was given) and why it
 * was forgotten.
 */
export type ClosedAgent = {
  id: SessionId;
  title: string;
  ownerId: SessionId;
  reason: ForgetReason;
};

/** What `closeForgettable` did: closed the agent and every session under it, or nothing. */
export type CloseOutcome = { closed: ClosedAgent[] } | { refused: ForgetRefusal };
