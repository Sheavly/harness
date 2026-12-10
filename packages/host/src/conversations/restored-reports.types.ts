import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';

/** A stored sub-agent: a session with a parent. */
export type SubAgentInfo = Extract<SessionInfo, { parentId: SessionId }>;

/**
 * What reading a completed sub-agent's stored history gave, for the report it owes: `read` its
 * final reply, `empty` (it wrote nothing: the sub-agent never got as far as its task), `damaged`
 * (the store read the file and proved it is not a log it can give back) or `unreadable` (the read
 * failed and proved nothing about the file, so the report is still owed).
 */
export type StoredReport =
  | { kind: 'read'; report: string }
  | { kind: 'empty' }
  | { kind: 'damaged' }
  | { kind: 'unreadable' };
