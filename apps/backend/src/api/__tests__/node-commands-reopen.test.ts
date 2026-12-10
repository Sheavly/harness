import { describe, expect, it } from 'vitest';
import { treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import { reply, testApi } from '../../testing/api.fake.js';
import { postToNode, refusalOf } from '../../testing/node-route.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedCommand } from '../../testing/served-command.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';

// A command to a node over HTTP after the server restarted and the conversation was reopened: the
// nodes the process took with it (a command) stay in the tree as history, and a command to one says
// it ended; the main agent goes on under the node it had.

const servers = useOpenedServers();

/** A conversation that ran a prompt and had a command running, reopened by a new process on its store. */
async function reopened() {
  const first = await servedConversation({ servers });
  const command = await servedCommand(first);
  const firstMain = first.harness.sessions.nodeIdOf(first.harness.mainSession.id) ?? '';
  const api = testApi({ go: [reply('done')] }, first.store);
  const world = { api, id: first.id };
  const opened = await api.request(`/stored-conversations/${first.id}/reopen`, { method: 'POST' });

  expect(opened.status).toBe(200);

  const tree = treeSnapshotSchema.parse(
    await (await api.request(`/conversations/${first.id}/tree`)).json(),
  );
  // The main agent is the one open agent with no parent, and is the node the first life had.
  const main = tree.nodes.find(
    (node) => node.kind === 'agent' && node.parent === undefined && node.state === 'idle',
  );

  if (!main) throw new Error('the reopened conversation has no main agent');

  // What the process took with it: lost, as history now.
  const firstLife = tree.nodes.filter((node) => node.state === 'lost').map((node) => node.id);

  return { world, store: first.store, command, firstLife, main: main.id, firstMain };
}

describe('a command to a node of the first life of a reopened conversation, over HTTP', () => {
  it('is refused as ended, as to a node that ended, for every node the first life lost', async () => {
    const { world, command, firstLife } = await reopened();

    expect(firstLife).toContain(command.node);

    for (const node of firstLife) {
      const cancel = await postToNode({ world, node, command: 'cancel' });
      const message = await postToNode({ world, node, command: 'messages', body: { text: 'hi' } });

      expect(await refusalOf(cancel)).toEqual({ status: 409, code: 'node_ended' });
      expect(await refusalOf(message)).toEqual({ status: 409, code: 'node_ended' });
    }
  });

  it('leaves an id the conversation never issued, or that is no node id, as not found', async () => {
    const { world } = await reopened();

    for (const node of ['c99', 'not-a-node']) {
      const cancel = await postToNode({ world, node, command: 'cancel' });
      const message = await postToNode({ world, node, command: 'messages', body: { text: 'hi' } });

      expect(await refusalOf(cancel)).toEqual({ status: 404, code: 'not_found' });
      expect(await refusalOf(message)).toEqual({ status: 404, code: 'not_found' });
    }
  });

  it('keeps the rule through a second reopen: the nodes lost in the first life are still ended', async () => {
    const { world, store, firstLife } = await reopened();
    const again = testApi({ go: [reply('done')] }, store);
    const opened = await again.request(`/stored-conversations/${world.id}/reopen`, {
      method: 'POST',
    });

    expect(opened.status).toBe(200);

    for (const node of firstLife) {
      const cancel = await postToNode({
        world: { api: again, id: world.id },
        node,
        command: 'cancel',
      });

      expect(await refusalOf(cancel)).toEqual({ status: 409, code: 'node_ended' });
    }
  });

  it('still takes a message for the main agent, whose node is the one the first life had', async () => {
    const { world, firstLife, main, firstMain } = await reopened();

    expect(firstLife).not.toContain(main);
    expect(main).toBe(firstMain);
    expect(
      (await postToNode({ world, node: main, command: 'messages', body: { text: 'hi' } })).status,
    ).toBe(204);
  });
});
