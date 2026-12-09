import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SessionRegistry } from './sessions.service.js';

/**
 * Closes the sub-agent `id`: ends it and every idle session under it as completed, then releases
 * them, and returns whether it did. A session that is running has work in hand, so nothing is
 * closed and false comes back (stopping one is cancelling its task); so it does for a main
 * session and for an id that is unknown or already released.
 */
export function closeAgent(params: {
  registry: Pick<SessionRegistry, 'list' | 'get' | 'end' | 'releaseAgent'>;
  id: SessionId;
}): boolean {
  const { registry, id } = params;
  const root = registry.get(id);

  if (!root || !('parentId' in root)) return false;

  // The list has a parent before every session it started, so one pass finds every descendant.
  const members = new Set<SessionId>([id]);
  const under = registry.list().filter((session) => {
    if (session.id !== id && !('parentId' in session && members.has(session.parentId))) {
      return false;
    }

    members.add(session.id);

    return true;
  });

  if (under.some((session) => session.state === 'running')) return false;

  for (const session of under) {
    if (session.state === 'idle') registry.end({ id: session.id, state: 'completed' });
  }

  return registry.releaseAgent(id);
}
