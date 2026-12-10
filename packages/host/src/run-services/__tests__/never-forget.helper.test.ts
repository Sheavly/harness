import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { idleWorld } from '../../testing/idle-world.fake.js';

const refused = (reason: string) => ({ ok: false, reason });

describe('the never-forget check', () => {
  it('accepts an idle sub-agent with nothing owed', () => {
    const world = idleWorld();

    expect(world.check(world.idleAgent())).toEqual({ ok: true });
  });

  it('refuses a session that is not a sub-agent of the registry', () => {
    const world = idleWorld();

    expect(world.check(world.main)).toEqual(refused('unknown'));
    expect(world.check(sessionIdSchema.parse('nobody'))).toEqual(refused('unknown'));
  });

  it('refuses a sub-agent that is not idle', () => {
    const world = idleWorld();

    expect(world.check(world.runningAgent())).toEqual(refused('not_idle'));
  });

  it('refuses an idle sub-agent with a run in flight', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.agents.markRunning(agent);

    expect(world.check(agent)).toEqual(refused('running'));

    world.agents.unmarkRunning(agent);

    expect(world.check(agent)).toEqual({ ok: true });
  });

  it('refuses while a task of it has not delivered its report', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.startTaskOf(agent);

    expect(world.check(agent)).toEqual(refused('report_pending'));
  });

  it('refuses a task held in an await_tasks group, before a pending report', () => {
    const world = idleWorld();
    const agent = world.idleAgent();
    const grouped = world.startTaskOf(agent);

    world.startTaskOf(agent);
    world.tasks.group({ ids: [grouped.id], reason: 'waiting for both' });

    expect(world.check(agent)).toEqual(refused('group_member'));
  });

  it('refuses while an approval of it waits', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.askApprovalOf(agent);

    expect(world.check(agent)).toEqual(refused('approval_pending'));
  });

  it('does not count an approval that names no session', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.askApprovalOf();

    expect(world.check(agent)).toEqual({ ok: true });
  });

  it('refuses while a message is queued for it', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.queueMessageFor(agent);

    expect(world.check(agent)).toEqual(refused('queued_messages'));
  });

  it('does not count an extension notice in the outbox', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.queueNoticeFor(agent);

    expect(world.check(agent)).toEqual({ ok: true });
  });
});

describe('the never-forget check over the subtree', () => {
  /** An idle agent with an idle child under it; the rule is put on the child. */
  function tree() {
    const world = idleWorld();
    const { agent, child } = world.idleChain();

    return { world, agent, child };
  }

  it('accepts an idle tree', () => {
    const { world, agent } = tree();

    expect(world.check(agent)).toEqual({ ok: true });
  });

  it('refuses the ancestor when a descendant is running', () => {
    const { world, agent, child } = tree();

    world.registry.resume(child);

    expect(world.check(agent)).toEqual(refused('not_idle'));
  });

  it('refuses the ancestor when a descendant has a run in flight', () => {
    const { world, agent, child } = tree();

    world.agents.markRunning(child);

    expect(world.check(agent)).toEqual(refused('running'));
  });

  it('refuses the ancestor when a descendant owes a task report', () => {
    const { world, agent, child } = tree();

    world.startTaskOf(child);

    expect(world.check(agent)).toEqual(refused('report_pending'));
  });

  it('refuses the ancestor when a descendant waits on an approval', () => {
    const { world, agent, child } = tree();

    world.askApprovalOf(child);

    expect(world.check(agent)).toEqual(refused('approval_pending'));
  });

  it('refuses the ancestor when a message is queued for a descendant', () => {
    const { world, agent, child } = tree();

    world.queueMessageFor(child);

    expect(world.check(agent)).toEqual(refused('queued_messages'));
  });

  it('refuses the ancestor when a task of a descendant is held in a group', () => {
    const { world, agent, child } = tree();
    const grouped = world.startTaskOf(child);

    world.tasks.group({ ids: [grouped.id], reason: 'waiting for it' });

    expect(world.check(agent)).toEqual(refused('group_member'));
  });

  it('does not count an extension notice queued for a descendant', () => {
    const { world, agent, child } = tree();

    world.queueNoticeFor(child);

    expect(world.check(agent)).toEqual({ ok: true });
  });

  it('is stricter than the scope: an ended descendant that is not released yet refuses', () => {
    const world = idleWorld();
    const agent = world.runningAgent();
    const child = world.runningAgent(agent);

    world.registry.end({ id: child, state: 'completed' });
    world.registry.idle({ id: agent, outcome: 'completed' });

    expect(world.check(agent)).toEqual(refused('not_idle'));
  });

  it('does not refuse a descendant because of its ancestor', () => {
    const { world, agent, child } = tree();

    world.startTaskOf(agent);

    expect(world.check(child)).toEqual({ ok: true });
  });
});
