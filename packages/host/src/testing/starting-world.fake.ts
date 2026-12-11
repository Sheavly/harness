import {
  BACKGROUND_TASKS,
  CHILD_SESSIONS,
  NODES,
} from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { MAX_SCOPE_CHILDREN } from '../run-services/run-services.constants.js';
import { scopeRun } from './scope-run.fake.js';

const GRANTS = [
  'sub-agent:create',
  'sub-agent:message',
  'sub-agent:report',
  'task:start',
  'task:read',
  'task:cancel',
  'node:read',
];
const SERVICES = [CHILD_SESSIONS.name, BACKGROUND_TASKS.name, NODES.name];
const STEP_MS = 1000;

/**
 * Test-only: a real run with two extensions, `a` and `b`, that both start sub-agents and commands
 * and read nodes, as the app's extensions do. `a` is the one the top-level `start` and
 * `idleAfterStep` act as; `other` is `b`. `advance` moves the test's fixed clock, so each
 * `idleAfterStep` is a step later than the last. `maxIdleSubAgents` is the per-owner cap.
 */
export async function startingWorld(params: {
  advance: (ms: number) => void;
  maxIdleSubAgents?: number;
}) {
  const run = scopeRun({
    ...(params.maxIdleSubAgents !== undefined && { maxIdleSubAgents: params.maxIdleSubAgents }),
  });

  await run.activate([
    { name: 'a', requires: SERVICES, grants: GRANTS },
    { name: 'b', requires: SERVICES, grants: GRANTS },
  ]);

  const main = run.harness.mainSession.id;
  const { sessions, nodes } = run.harness;
  const actingAs = (name: string) => {
    const services = run.servicesOf(name);
    const children = services.get(CHILD_SESSIONS);

    return {
      children,
      tasks: services.get(BACKGROUND_TASKS),
      nodeReader: services.get(NODES),
      start: (title: string, parentId: SessionId = main) =>
        children.startChild({ parentId, startedByCall: callIdSchema.parse(title), title }),
    };
  };
  /** `id` finishes a run and stays idle, a step after the last thing that happened. */
  const idleAfterStep = (id: SessionId) => {
    params.advance(STEP_MS);
    sessions.idle({ id, outcome: 'completed' });
  };

  const a = actingAs('a');

  return {
    run,
    main,
    sessions,
    ...a,
    other: actingAs('b'),
    idleAfterStep,
    fillNodes: () => {
      while (nodes.list().length < MAX_TREE_NODES) nodes.open({ kind: 'command', title: 'filler' });
    },
    /**
     * Fills `a`'s scope: one running agent `top`, and `idle` for the rest, which went idle in the
     * order they started. Under the main session; the scope is then at `MAX_SCOPE_CHILDREN`.
     */
    fillScopeWithIdle: () => {
      const top = a.start('top');
      const idle = Array.from({ length: MAX_SCOPE_CHILDREN - 1 }, (_, index) =>
        a.start(`idle-${String(index)}`),
      );

      for (const agent of idle) idleAfterStep(agent.id);

      return { top, idle };
    },
  };
}
