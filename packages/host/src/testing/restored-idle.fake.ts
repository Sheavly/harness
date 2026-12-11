import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import { NodeRegistry } from '@sheavly/runtime/nodes/node-registry.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';

/**
 * Test-only: a registry a stored conversation was read into, as a reopen leaves it: a main session
 * and one sub-agent that goes on, started at `startedAt`. The stored log says the agent was idle
 * since `idleSince` (none: it was running when the process stopped, so the reopen idles it and no
 * time is stored). Built straight from the log, so a time no real run would store can be tried.
 */
export function restoredRegistry(params: { startedAt: number; idleSince?: number }) {
  const { startedAt, idleSince } = params;
  const mainId = sessionIdSchema.parse('restored-main');
  const childId = sessionIdSchema.parse('restored-child');
  const main: SessionInfo = {
    id: mainId,
    rootId: mainId,
    depth: 1,
    title: 'Main',
    state: 'idle',
    lastOutcome: 'completed',
    startedAt,
  };
  const child: SessionInfo = {
    id: childId,
    rootId: mainId,
    parentId: mainId,
    startedByCall: callIdSchema.parse('restored-call'),
    depth: 2,
    title: 'Child',
    ...(idleSince === undefined
      ? { state: 'running' as const }
      : { state: 'idle' as const, lastOutcome: 'completed' as const }),
    startedAt,
  };
  const registry = new SessionRegistry({
    resume: {
      sessions: [main, child],
      lastTokens: [],
      openNodes: new Map([
        [mainId, nodeIdSchema.parse('a1')],
        [childId, nodeIdSchema.parse('a2')],
      ]),
      ...(idleSince !== undefined && { idleSince: new Map([[childId, idleSince]]) }),
    },
    nodes: new NodeRegistry({ ids: new NodeIds(2) }),
  });

  return { registry, main: mainId, child: childId };
}
