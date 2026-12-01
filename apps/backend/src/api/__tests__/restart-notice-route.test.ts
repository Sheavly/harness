import { describe, expect, it } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import { startRunningService } from '@sheavly/runtime/testing/tree-actions.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// What a client that reads the tree from its start hears after the server restarted and the
// conversation was reopened: the restart once, in order, between the closes and the new main agent.

const servers = useOpenedServers();

describe('the tree of a conversation reopened after a restart, over HTTP', () => {
  it('delivers the restart entry once from the start, after the lost nodes and before the new main agent', async () => {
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

    // Up to the new main agent's opening, which comes after the restart.
    for (;;) {
      const heard = await next();

      if (!heard || !('type' in heard.frame)) break;

      types.push(heard.frame.type);

      if (heard.frame.type === 'server_restarted') restarts.push(heard.frame);

      if (heard.frame.type === 'node_opened' && restarts.length > 0) break;
    }

    expect(types.filter((type) => type === 'server_restarted')).toHaveLength(1);
    expect(types.slice(-3)).toEqual(['node_closed', 'server_restarted', 'node_opened']);
    expect(restarts[0]).toMatchObject({
      lostNodes: [{ kind: 'agent' }, { kind: 'service' }],
      lostNodeCount: 2,
      approvalsGivenUp: 0,
    });
  });
});
