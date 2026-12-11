/**
 * The idle limits as the child-sessions scopes use them: each extension's scope closes only the
 * sub-agents it started, at the limits and for the per-owner cap, and what it closes is recorded.
 */
import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { ScopeLimitError } from '../../errors/scopes.errors.js';
import { startingWorld as worldOf } from '../../testing/starting-world.fake.js';
import { MAX_SCOPE_CHILDREN } from '../run-services.constants.js';

const clock = useFixedClock();
const startingWorld = (maxIdleSubAgents?: number) =>
  worldOf({ advance: clock.advance, ...(maxIdleSubAgents !== undefined && { maxIdleSubAgents }) });

type World = Awaited<ReturnType<typeof startingWorld>>;

/** What `who` may ask about the node of `agent`: the reason it was closed for, if it was. */
function closedFor(params: { world: World; agent: SessionId; node: string; who: SessionId }) {
  const { world, node, who } = params;

  return world.nodeReader.closedReason({ sessionId: who, id: nodeIdSchema.parse(node) });
}

/** The node of `agent` now, read before a close releases it. */
const nodeOf = (world: World, agent: SessionId) =>
  nodeIdSchema.parse(world.sessions.nodeIdOf(agent));

describe('the limits of one extension’s scope: another extension’s idle agents are not its to close', () => {
  it('at the node limit, closes its own idle agent and not the less recently active one of another', async () => {
    const world = await startingWorld();
    const theirs = world.other.start('theirs');
    const mine = world.start('mine');

    world.idleAfterStep(theirs.id);
    world.idleAfterStep(mine.id);
    world.fillNodes();
    world.start('fresh');

    expect(world.sessions.isReleased(mine.id)).toBe(true);
    expect(world.sessions.get(theirs.id)?.state).toBe('idle');
  });

  it('at the node limit, fails when only another extension’s agents could be closed', async () => {
    const world = await startingWorld();
    const theirs = world.other.start('theirs');

    world.idleAfterStep(theirs.id);
    world.fillNodes();

    expect(() => world.start('fresh')).toThrow(ScopeLimitError);
    expect(world.sessions.get(theirs.id)?.state).toBe('idle');
  });

  it('at the scope limit, closes its own idle agent and not the less recently active one of another', async () => {
    const world = await startingWorld();
    const theirs = world.other.start('theirs');
    const own = Array.from({ length: MAX_SCOPE_CHILDREN }, (_, index) =>
      world.start(`own-${String(index)}`),
    );

    world.idleAfterStep(theirs.id);
    world.idleAfterStep(own[0]?.id ?? world.main);
    world.start('fresh');

    expect(world.sessions.isReleased(own[0]?.id ?? world.main)).toBe(true);
    expect(world.sessions.get(theirs.id)?.state).toBe('idle');
  });

  it('at the scope limit, fails when its own are all running, whatever another extension holds idle', async () => {
    const world = await startingWorld();
    const theirs = world.other.start('theirs');

    for (let held = 0; held < MAX_SCOPE_CHILDREN; held++) world.start(`own-${String(held)}`);

    world.idleAfterStep(theirs.id);

    expect(() => world.start('fresh')).toThrow(ScopeLimitError);
    expect(world.sessions.get(theirs.id)?.state).toBe('idle');
  });

  it('keeps the per-owner cap for each extension apart: only an extension’s own idle agents count', async () => {
    const world = await startingWorld(1);
    const theirs = world.other.start('theirs');
    const first = world.start('first');
    const second = world.start('second');

    for (const agent of [theirs, first, second]) world.idleAfterStep(agent.id);

    await Promise.resolve();

    // Three are idle under the main session, but each extension keeps one of its own.
    expect(world.sessions.isReleased(first.id)).toBe(true);
    expect(world.sessions.get(second.id)?.state).toBe('idle');
    expect(world.sessions.get(theirs.id)?.state).toBe('idle');
  });
});

describe('a start keeps the owner within its cap before it makes room', () => {
  it('closes down to the cap at once, without waiting for an idle to be heard', async () => {
    const world = await startingWorld(1);
    const first = world.start('first');
    const second = world.start('second');

    world.idleAfterStep(first.id);
    world.idleAfterStep(second.id);
    // The checks the two idles asked for have not run: only the start makes this one.
    world.start('third');

    expect(world.sessions.isReleased(first.id)).toBe(true);
    expect(world.sessions.get(second.id)?.state).toBe('idle');

    await Promise.resolve();
  });
});

describe('what a hard-limit close records', () => {
  it('records node_cap for the agent closed at the node limit, for the starter’s owner and above, and no one beside', async () => {
    const world = await startingWorld();
    const top = world.start('top');
    const beside = world.start('beside');
    const kid = world.start('kid', top.id);
    const kidNode = nodeOf(world, kid.id);

    world.idleAfterStep(kid.id);
    world.fillNodes();
    world.start('fresh', top.id);

    const asked = (who: SessionId) => closedFor({ world, agent: kid.id, node: kidNode, who });

    expect(asked(top.id)).toBe('node_cap');
    expect(asked(world.main)).toBe('node_cap');
    expect(asked(beside.id)).toBeUndefined();
  });

  it('records node_cap for the agent closed at the scope limit, for its owner', async () => {
    const world = await startingWorld();
    const { top, idle } = world.fillScopeWithIdle();
    const oldest = idle[0]?.id ?? world.main;
    const oldestNode = nodeOf(world, oldest);

    world.start('fresh');

    expect(closedFor({ world, agent: oldest, node: oldestNode, who: world.main })).toBe('node_cap');
    expect(closedFor({ world, agent: oldest, node: oldestNode, who: top.id })).toBeUndefined();
  });
});

describe('a scope’s verbs on a sub-agent the host closed', () => {
  it('are refused with a SessionError: send and report say it was released, runChild that it is unknown', async () => {
    const world = await startingWorld();
    const closed = world.start('closed');

    world.idleAfterStep(closed.id);
    world.fillNodes();
    world.start('fresh');

    expect(world.sessions.isReleased(closed.id)).toBe(true);
    // Not "unknown": the scope holds the id until its next sweep of released children, so the
    // registry's own refusal, which says the session was released, is what a caller reads.
    expect(() => world.children.send({ id: closed.id, content: 'x', from: world.main })).toThrow(
      /released/,
    );
    expect(() => world.children.report({ id: closed.id, status: 'x' })).toThrow(/released/);
    // `runChild` checks the session is open first, and a released one is not in the registry.
    await expect(world.children.runChild({ child: closed } as never)).rejects.toThrow(
      /Unknown session/,
    );
  });
});
