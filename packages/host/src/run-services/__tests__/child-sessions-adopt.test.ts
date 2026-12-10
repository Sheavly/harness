import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { MAX_SCOPE_CHILDREN } from '../run-services.constants.js';

const MAIN = sessionIdSchema.parse('main');
const session = (name: string) => sessionIdSchema.parse(name);
const owner = (name: string, grants = ['sub-agent:create', 'sub-agent:message']) => ({
  name,
  requires: [CHILD_SESSIONS.name],
  grants,
});

const main: SessionInfo = {
  id: MAIN,
  rootId: MAIN,
  depth: 1,
  title: 'Main',
  state: 'idle',
  lastOutcome: 'completed',
  startedAt: 1,
};

/** A sub-agent the stopped process left idle, under `parent`. */
function idleAgent(params: { name: string; parent: SessionId; depth: number }): SessionInfo {
  const { name, parent, depth } = params;

  return {
    id: session(name),
    parentId: parent,
    startedByCall: callIdSchema.parse(`call-${name}`),
    rootId: MAIN,
    depth,
    title: name,
    state: 'idle',
    lastOutcome: 'completed',
    startedAt: 2,
  };
}

/** `count` idle sub-agents of the main session, `agent-0` first. */
function topLevelAgents(count: number): SessionInfo[] {
  return Array.from({ length: count }, (_, index) =>
    idleAgent({ name: `agent-${String(index)}`, parent: MAIN, depth: 2 }),
  );
}

/**
 * A run on a reopened conversation: `agents` come back idle under the nodes `a2`, `a3`, … (the
 * main agent's is `a1`), `going` of them (all by default) named by `openNodes`.
 */
function reopenedRun(agents: readonly SessionInfo[], going: readonly SessionInfo[] = agents) {
  const nodeOf = new Map<SessionId, ReturnType<typeof nodeIdSchema.parse>>([
    [MAIN, nodeIdSchema.parse('a1')],
    ...going.map(
      (agent) => [agent.id, nodeIdSchema.parse(`a${agents.indexOf(agent) + 2}`)] as const,
    ),
  ]);
  const resume: StoredLog = { sessions: [main, ...agents], lastTokens: [], openNodes: nodeOf };

  return scopeRun({ reopened: { resume, ids: new NodeIds(agents.length + 1) } });
}

describe('adopting the sub-agents a reopened conversation went on with', () => {
  const first = idleAgent({ name: 'first', parent: MAIN, depth: 2 });
  const second = idleAgent({ name: 'second', parent: first.id, depth: 3 });

  it('gives them to the extension, parents first, idle and under the nodes they had, and acts on them as on its own', async () => {
    const run = reopenedRun([first, second]);

    await run.activate([owner('agents')]);

    const scope = run.servicesOf('agents').get(CHILD_SESSIONS);
    const adopted = scope.adoptRestored();

    expect(adopted.map(({ id }) => id)).toEqual(['first', 'second']);
    expect(adopted[0]).toMatchObject({ parentId: MAIN, depth: 2 });
    expect(Object.isFrozen(adopted[0])).toBe(true);
    expect(run.harness.sessions.get(first.id)).toMatchObject({ state: 'idle' });
    expect(run.harness.sessions.nodeIdOf(first.id)).toBe('a2');
    // Owned now: a message to it goes through, which a session it did not own would refuse.
    expect(() => {
      scope.send({ id: first.id, content: 'again', from: MAIN });
    }).not.toThrow();
  });

  it('gives them once: the first extension to ask owns them, and a second finds none', async () => {
    const run = reopenedRun([first]);

    await run.activate([owner('one'), owner('two')]);

    const one = run.servicesOf('one').get(CHILD_SESSIONS);
    const two = run.servicesOf('two').get(CHILD_SESSIONS);

    expect(one.adoptRestored()).toHaveLength(1);
    expect(one.adoptRestored()).toEqual([]);
    expect(two.adoptRestored()).toEqual([]);
    // The second never owned it: to it the session is an unknown one.
    expect(() => {
      two.send({ id: first.id, content: 'x', from: MAIN });
    }).toThrow(SessionError);
  });

  it('is empty for a conversation that was not reopened', async () => {
    const run = scopeRun();

    await run.activate([owner('agents')]);
    expect(run.servicesOf('agents').get(CHILD_SESSIONS).adoptRestored()).toEqual([]);
  });

  it('is refused without the grant to create sub-agents', async () => {
    const run = reopenedRun([first]);

    await run.activate([owner('reader', ['sub-agent:message'])]);

    const scope = run.servicesOf('reader').get(CHILD_SESSIONS);

    expect(() => scope.adoptRestored()).toThrow(ExtensionUndeclaredError);
    expect(() => scope.adoptRestored()).toThrow(/sub-agent:create/);
    // Refused before anything was taken: an extension with the grant still gets them.
    expect(run.harness.sessions.takeRestoredAgents()).toHaveLength(1);
  });

  it('leaves out a child whose parent it does not own, which stays as it was and claimable', async () => {
    // The last top-level agent is past the bound, so its child has no owned parent.
    const top = topLevelAgents(MAX_SCOPE_CHILDREN + 1);
    const over = top.at(-1);

    if (!over) throw new Error('no agent past the bound');

    const below = idleAgent({ name: 'below', parent: over.id, depth: 3 });
    const run = reopenedRun([...top, below]);

    await run.activate([owner('agents')]);

    const adopted = run.servicesOf('agents').get(CHILD_SESSIONS).adoptRestored();

    expect(adopted).toHaveLength(MAX_SCOPE_CHILDREN);
    expect(adopted.map(({ id }) => id)).not.toContain('below');
    expect(run.harness.sessions.get(below.id)).toMatchObject({ state: 'idle' });
    expect(run.harness.sessions.takeRestoredAgents().map(({ id }) => id)).toEqual([
      over.id,
      'below',
    ]);
  });

  it('owns no more than a scope may: the rest stay as they were', async () => {
    const run = reopenedRun(topLevelAgents(MAX_SCOPE_CHILDREN + 2));

    await run.activate([owner('agents')]);

    const adopted = run.servicesOf('agents').get(CHILD_SESSIONS).adoptRestored();

    expect(adopted).toHaveLength(MAX_SCOPE_CHILDREN);
    expect(adopted.at(-1)?.id).toBe(`agent-${String(MAX_SCOPE_CHILDREN - 1)}`);
    expect(run.harness.sessions.get(session(`agent-${String(MAX_SCOPE_CHILDREN)}`))).toMatchObject({
      state: 'idle',
    });
  });

  it('leaves what is over the bound claimable by the next extension that asks', async () => {
    const run = reopenedRun(topLevelAgents(MAX_SCOPE_CHILDREN + 2));

    await run.activate([owner('one'), owner('two')]);

    const one = run.servicesOf('one').get(CHILD_SESSIONS).adoptRestored();
    const two = run.servicesOf('two').get(CHILD_SESSIONS).adoptRestored();

    expect(one).toHaveLength(MAX_SCOPE_CHILDREN);
    expect(two.map(({ id }) => id)).toEqual([
      `agent-${String(MAX_SCOPE_CHILDREN)}`,
      `agent-${String(MAX_SCOPE_CHILDREN + 1)}`,
    ]);
    expect(run.harness.sessions.takeRestoredAgents()).toEqual([]);
  });
});
