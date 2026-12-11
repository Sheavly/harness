import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';

/** `id` and every session started under it, at any depth. */
export function subtreeOf(params: {
  id: SessionId;
  registry: Pick<SessionRegistry, 'list'>;
}): Set<SessionId> {
  const { id, registry } = params;
  // The registry lists a parent before every session it started, so one pass finds them all.
  const members = new Set<SessionId>([id]);

  for (const session of registry.list()) {
    if ('parentId' in session && members.has(session.parentId)) members.add(session.id);
  }

  return members;
}
