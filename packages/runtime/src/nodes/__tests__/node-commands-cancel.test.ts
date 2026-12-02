import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { NodeIds } from '../node-ids.service.js';
import {
  cancelAsUser,
  commandsWorld,
  refusalOf,
  startSubAgent,
  startWork,
} from '../../testing/node-commands-world.fake.js';

describe('who is told of a cancelled task', () => {
  it('queues a notice for the session that started the task when the user cancels it', async () => {
    const world = commandsWorld();
    const command = startWork({ world, kind: 'task' });

    await cancelAsUser({ world, node: command.node });

    const [delivery] = world.tasks.takeDeliveries(world.main.id);

    expect(delivery?.tasks).toMatchObject([{ id: command.task.id, status: 'cancelled' }]);
    expect(world.tasks.takeDeliveries(world.main.id)).toEqual([]);
  });

  it('tells nobody else: a session that did not start the task has nothing to take', async () => {
    const world = commandsWorld();
    const command = startWork({ world, kind: 'task' });

    await cancelAsUser({ world, node: command.node });

    expect(world.tasks.takeDeliveries(world.child.id)).toEqual([]);
    expect(world.tasks.hasDeliveries(world.main.id)).toBe(true);
  });

  it('queues a notice for a sub-agent the user stopped, so its starter is told it ended', async () => {
    const world = commandsWorld();
    const sub = startSubAgent(world);

    await cancelAsUser({ world, node: sub.node });

    expect(world.tasks.takeDeliveries(world.main.id)[0]?.tasks).toMatchObject([
      { id: sub.task.id, status: 'cancelled' },
    ]);
  });

  it('queues nothing when the agent cancels its own task: it asked, so it knows', async () => {
    const world = commandsWorld();
    const command = startWork({ world, kind: 'task' });

    await world.tasks.cancel(command.task.id);

    expect(world.tasks.hasDeliveries(world.main.id)).toBe(false);
    expect(world.tasks.takeDeliveries(world.main.id)).toEqual([]);
  });

  it('keeps a cancelled member of a group in the group’s one notice, with no notice of its own', async () => {
    const world = commandsWorld();
    const first = startWork({ world, kind: 'task' });
    const second = startWork({ world, kind: 'task' });

    world.tasks.group({ ids: [first.task.id, second.task.id], reason: 'both' });
    await cancelAsUser({ world, node: first.node });

    expect(world.tasks.hasDeliveries(world.main.id)).toBe(false);

    second.finish(0);
    await world.tasks.nextSettled();

    expect(world.tasks.takeDeliveries(world.main.id)).toMatchObject([
      {
        reason: 'both',
        tasks: [
          { id: first.task.id, status: 'cancelled' },
          { id: second.task.id, status: 'completed' },
        ],
      },
    ]);
  });
});

describe('nodes of an earlier life', () => {
  it('are refused as ended, and an id past the counter stays unknown', () => {
    const world = commandsWorld({ ids: new NodeIds(5) });
    const earlier = nodeIdSchema.parse('c3');
    const never = nodeIdSchema.parse('c99');

    expect(refusalOf(() => world.commands.target(earlier))).toMatchObject({
      reason: 'node_ended',
      nodeId: earlier,
    });
    expect(refusalOf(() => world.commands.target(never))?.reason).toBe('unknown_node');
    expect(world.commands.target(world.mainNode).kind).toBe('main-agent');
  });
});
