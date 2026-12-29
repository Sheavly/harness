import { describe, expect, it } from 'vitest';
import { NOT_STARTED_STATUS } from '../../conversation/conversation.constants.js';
import type { SessionPhase, SessionStatus } from '../../conversation/conversation.types.js';
import { approvalsLockedReason } from '../approvals-lock.utils.js';

const status = (change: Partial<SessionStatus>): SessionStatus => ({
  ...NOT_STARTED_STATUS,
  ...change,
});

describe('when the approvals may be answered', () => {
  it('only while the conversation is live and its stream is whole', () => {
    expect(approvalsLockedReason(status({ phase: 'live' }))).toBeUndefined();
  });

  it.each(['connecting', 'ended', 'failed'] as SessionPhase[])(
    'never while the phase is %s, and says why',
    (phase) => {
      expect(approvalsLockedReason(status({ phase }))).toEqual(expect.any(String));
    },
  );

  it('not when the views stream is lost, though the conversation is live', () => {
    expect(approvalsLockedReason(status({ phase: 'live', viewsLost: true }))).toEqual(
      expect.any(String),
    );
  });

  it('a new session starts locked: after Reconnect nothing drawn can be answered until it is live', () => {
    expect(approvalsLockedReason(NOT_STARTED_STATUS)).toEqual(expect.any(String));
  });
});
