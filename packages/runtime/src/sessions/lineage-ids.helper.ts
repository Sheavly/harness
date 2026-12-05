import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';

/** Where the lineage reads a live session from: the registry's own sessions. */
type LiveSessions = { get: (id: SessionId) => SessionInfo | undefined };

/** `id` and every live ancestor, up to the main session (last), each a copy. */
export function lineageOf(params: { id: SessionId; sessions: LiveSessions }): SessionInfo[] {
  const { id, sessions } = params;
  const chain: SessionInfo[] = [];
  let current = sessions.get(id);

  while (current) {
    chain.push({ ...current });
    current = 'parentId' in current ? sessions.get(current.parentId) : undefined;
  }

  return chain;
}
