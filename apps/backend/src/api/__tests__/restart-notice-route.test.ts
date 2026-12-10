import { describe, expect, it } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import { startRunningService } from '@sheavly/runtime/testing/tree-actions.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// What a client that reads the tree from its start hears after the server restarted and the
// conversation was reopened: the restart once, in order, after the nodes it lost. The main agent
// goes on under the node it had, so no node opens.

const servers = useOpenedServers();

describe('the tree of a conversation reopened after a restart, over HTTP', () => {
  it('delivers the restart entry once from the start, after the lost nodes, and opens no new main agent', async () => {
    const world = await servedConversation({ servers });

    startRunningService(world.harness);
    await world.harness.treeChannel?.flush();

    // A new process over the same store: the first never closed anything.
    const reopened = testApi({ go: [reply('done')] }, world.store);
    const client = createClient({
      url: await servers.listen(reopened.app.fetch),
      token: TEST_TOKEN,
    });

    await client.call('reopenConversation', { id: world.id });

    const next = framesOf(
      await client.open('streamChannels', {
        id: world.id,
        body: { subscriptions: [{ channel: 'tree', from: 'start' }] },
      }),
    );
    const types: string[] = [];
    const restarts: unknown[] = [];

    // Up to the restart: the main agent was idle and is as it was, so nothing is written for it.
    for (;;) {
      const heard = await next();

      if (!heard || !('type' in heard.frame)) break;

      types.push(heard.frame.type);

      if (heard.frame.type === 'server_restarted') restarts.push(heard.frame);

      if (restarts.length > 0) break;
    }

    expect(types.filter((type) => type === 'server_restarted')).toHaveLength(1);
    // Replayed from the start: the first life's two nodes (the main agent and the service) opened.
    expect(types.filter((type) => type === 'node_opened')).toHaveLength(2);
    expect(types.slice(-2)).toEqual(['node_closed', 'server_restarted']);
    expect(restarts[0]).toMatchObject({
      lostNodes: [{ kind: 'service' }],
      lostNodeCount: 1,
      approvalsGivenUp: 0,
    });
  });
});
