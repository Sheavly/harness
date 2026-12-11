import { afterEach, describe, expect, it, vi } from 'vitest';
import { HISTORY, NODES } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { closeForgettable } from '../close-forgettable.helper.js';
import { ClosedAgents } from '../closed-agents.service.js';
import { IdleAgents } from '../idle-agents.service.js';

const reader = { name: 'reader', requires: [NODES.name], grants: ['node:read'] };

// A log with nothing in it: the test reads which sessions are listed, not what they hold.
const emptyLog = {
  append: () => Promise.resolve(undefined),
  read: () => ({
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true as const, value: undefined }),
    }),
  }),
};

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The record `runServices` made, reached the only way nothing production-facing needs to offer:
 * a spy on `lookup` notes the instance the node reader asks, so a close made with that very
 * instance is what a host policy would do. A probe of an id the registry never had makes the
 * reader ask. If `runServices` stopped asking the record at all, no instance is ever seen.
 */
function recordOfRun(probe: () => void): ClosedAgents {
  const lookup = vi.spyOn(ClosedAgents.prototype, 'lookup');

  probe();

  const [seen] = lookup.mock.contexts;

  if (!(seen instanceof ClosedAgents)) {
    throw new Error('the node reader of runServices never asked a ClosedAgents');
  }

  return seen;
}

describe('the closed record behind the nodes service of runServices', () => {
  it('answers through the nodes scope for a sub-agent closed with the record the run made, whose history stays listed', async () => {
    const run = scopeRun({ historyAccess: { logOf: () => emptyLog } });
    const { sessions, tasks, approvals, mainSession } = run.harness;
    const child = sessions.startChild({
      parentId: mainSession.id,
      startedByCall: callIdSchema.parse('wiring-call'),
      title: 'Wired',
    });
    const beside = sessions.startChild({
      parentId: mainSession.id,
      startedByCall: callIdSchema.parse('wiring-beside'),
      title: 'Beside',
    });

    await run.activate([
      { ...reader, requires: [NODES.name, HISTORY.name], grants: ['node:read', 'history:read'] },
    ]);

    const services = run.servicesOf('reader');
    const nodes = services.get(NODES);
    const node = nodeIdSchema.parse(sessions.nodeIdOf(child.id));
    const closed = recordOfRun(() => {
      nodes.closedReason({ sessionId: mainSession.id, id: nodeIdSchema.parse('zz9') });
    });

    sessions.idle({ id: child.id, outcome: 'completed' });

    expect(nodes.closedReason({ sessionId: mainSession.id, id: node })).toBeUndefined();
    expect(
      closeForgettable({
        id: child.id,
        ownerId: mainSession.id,
        reason: 'idle_time',
        registry: sessions,
        tasks,
        approvals,
        agents: new IdleAgents({ registry: sessions }),
        closed,
      }),
    ).toMatchObject({ closed: [{ id: child.id }] });
    expect(nodes.closedReason({ sessionId: mainSession.id, id: node })).toBe('idle_time');
    expect(nodes.closedReason({ sessionId: beside.id, id: node })).toBeUndefined();
    // What `search_history` without a session searches: a closed sub-agent is released, and a
    // released session is still listed for the session above it.
    expect(sessions.get(child.id)).toBeUndefined();
    expect(
      services
        .get(HISTORY)
        .sessions(mainSession.id)
        .map((each) => each.id),
    ).toContain(child.id);
  });

  it('starts empty on a run rebuilt from a stored log, even for an id closed in the life before', async () => {
    const before = scopeRun();
    const { sessions, mainSession } = before.harness;
    const child = sessions.startChild({
      parentId: mainSession.id,
      startedByCall: callIdSchema.parse('earlier-call'),
      title: 'Earlier',
    });

    await before.activate([reader]);

    const earlier = before.servicesOf('reader').get(NODES);
    const node = nodeIdSchema.parse(sessions.nodeIdOf(child.id));
    const closed = recordOfRun(() => {
      earlier.closedReason({ sessionId: mainSession.id, id: nodeIdSchema.parse('zz9') });
    });

    closed.record({ nodeId: node, reason: 'node_cap', ownerIds: [mainSession.id] });
    sessions.end({ id: child.id, state: 'completed' });
    sessions.release(child.id);

    expect(earlier.closedReason({ sessionId: mainSession.id, id: node })).toBe('node_cap');

    // The same owner as before the stop, so only the record can tell the two lives apart.
    const mainId = mainSession.id;
    const main: SessionInfo = {
      id: mainId,
      rootId: mainId,
      depth: 1,
      title: 'Main',
      state: 'idle',
      lastOutcome: 'completed',
      startedAt: 1,
    };
    const after = scopeRun({
      reopened: {
        resume: {
          sessions: [main],
          lastTokens: [],
          openNodes: new Map([[mainId, nodeIdSchema.parse('a1')]]),
        },
        ids: new NodeIds(2),
      },
    });

    await after.activate([reader]);

    expect(
      after.servicesOf('reader').get(NODES).closedReason({ sessionId: mainId, id: node }),
    ).toBe(undefined);
  });
});
