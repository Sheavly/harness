import { describe, expect, it } from 'vitest';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { NodeCommandError } from '../../errors/node-commands.errors.js';
import { MAX_QUEUED_MESSAGES } from '../../sessions/sessions.constants.js';
import { NodeIds } from '../node-ids.service.js';
import {
  CALL,
  commandsWorld,
  extensionNode,
  startSubAgent,
  startWork,
} from '../../testing/node-commands-world.fake.js';

/** A main session id no refusal's wording contains, so a match is the id itself. */
const MAIN_SESSION = 'session-7f3a9c41';

type World = ReturnType<typeof commandsWorld>;

/** What a command to `nodeId` is refused with, or undefined when it is not refused. */
async function refusedWith(params: {
  world: World;
  nodeId: NodeId;
  command: 'cancel' | 'message';
}): Promise<NodeCommandError | undefined> {
  const { world, nodeId, command } = params;

  try {
    const target = world.commands.target(nodeId);

    if (command === 'cancel') await world.commands.cancel({ nodeId, target });
    else world.commands.message({ nodeId, target, text: 'hi' });
  } catch (caughtError) {
    if (caughtError instanceof NodeCommandError) return caughtError;

    throw caughtError;
  }

  return undefined;
}

/** A node of every kind that refuses, with the command it is refused and the reason it is. */
async function refusalNodes(world: World) {
  const sub = startSubAgent(world);
  const command = startWork({ world, kind: 'task' });
  const service = startWork({ world, kind: 'service' });
  const extension = extensionNode(world);
  const ended = startWork({ world, kind: 'task' });
  const released = startWork({ world, kind: 'task' });

  ended.finish(0);
  released.finish(0);
  await world.tasks.nextSettled();
  world.tasks.takeUnreported();
  world.tasks.release(released.task.id);

  // The world's counter starts past the earlier life's numbers: `c3` is one of them.
  const earlier = nodeIdSchema.parse('c3');

  for (let each = 0; each < MAX_QUEUED_MESSAGES; each += 1) {
    world.sessions.send({ id: world.main.id, content: 'x', from: 'user' });
  }

  // A sub-agent no task runs: nothing stops it.
  const bare = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'bare',
  });
  const idle = world.sessions.nodeIdOf(bare.id) ?? world.mainNode;

  return [
    { command: 'message', nodeId: nodeIdSchema.parse('c99'), reason: 'unknown_node' },
    { command: 'message', nodeId: ended.node, reason: 'node_ended' },
    { command: 'message', nodeId: released.node, reason: 'node_ended' },
    { command: 'message', nodeId: earlier, reason: 'node_ended' },
    { command: 'cancel', nodeId: earlier, reason: 'node_ended' },
    { command: 'message', nodeId: sub.node, reason: 'cannot_message' },
    { command: 'message', nodeId: command.node, reason: 'cannot_message' },
    { command: 'message', nodeId: service.node, reason: 'cannot_message' },
    { command: 'message', nodeId: extension, reason: 'cannot_message' },
    { command: 'cancel', nodeId: world.mainNode, reason: 'cannot_cancel' },
    { command: 'cancel', nodeId: extension, reason: 'cannot_cancel' },
    { command: 'cancel', nodeId: idle, reason: 'cannot_cancel' },
    { command: 'message', nodeId: world.mainNode, reason: 'inbox_full' },
  ] as const;
}

describe('what a refusal of a command to a node says', () => {
  it('names the node it was asked about, and no session of the conversation', async () => {
    const world = commandsWorld({ mainId: MAIN_SESSION, ids: new NodeIds(5) });
    const asked = await refusalNodes(world);
    const sessionIds = world.sessions.list().map((session) => session.id);

    expect(sessionIds).toContain(MAIN_SESSION);

    for (const { command, nodeId, reason } of asked) {
      const refusal = await refusedWith({ world, nodeId, command });

      expect(refusal?.reason).toBe(reason);
      expect(refusal?.message).toContain(nodeId);

      for (const sessionId of sessionIds) expect(refusal?.message).not.toContain(sessionId);
    }
  });

  it('covers every reason a refusal has', async () => {
    const asked = await refusalNodes(commandsWorld({ ids: new NodeIds(5) }));

    expect(new Set(asked.map(({ reason }) => reason))).toEqual(
      new Set(['unknown_node', 'node_ended', 'cannot_cancel', 'cannot_message', 'inbox_full']),
    );
  });
});
