import { describe, expect, it } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import { subscribeChannels } from '@sheavly/client/client/subscribe.helper';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { toolCall } from '@sheavly/testing/provider/routed-provider.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import { mainAgentOf, runOnChannels } from '../../testing/channel-run.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// A conversation's history is replayed to the client that answers approvals, on every connect. An
// entry whose text holds U+2028 or U+2029 (JSON leaves both unescaped) must not stop that
// connection: it follows the tree and the main agent's channel in one request, so with a frame it
// cannot read nobody listens, and a command that needs approval is refused instead of asked.

const asks = () => [
  toolCall({ id: 'c1', name: 'ask', input: {} }),
  { type: 'done' as const, stopReason: 'tool_use' as const },
];

const servers = useOpenedServers();

describe('approvals over a replayed history that holds line separators', () => {
  it('are still asked, and answered, by a client that replays the history', async () => {
    const separators = 'before\u2028middle\u2029after';
    // The first prompt's reply holds the separators and is history by the time the second asks.
    const api = testApi({ go: [reply(separators), asks, reply('done')] });
    const url = await servers.listen(api.app.fetch);
    const client = createClient({ url, token: TEST_TOKEN });
    const id = conversationIdSchema.parse(
      (await client.call('startConversation', { body: {} })).id,
    );

    for await (const _heard of runOnChannels({ client, id, text: 'go' }));

    const main = await mainAgentOf({ client, id });
    const leave = new AbortController();
    const replayed: string[] = [];
    const answers: Promise<void>[] = [];
    const answered: string[] = [];

    try {
      // One connection holds the tree, where the approval is seen and answered, and the main
      // agent's channel, which replays the separators: a frame it cannot read ends the connection
      // and leaves nobody answering.
      const frames = await subscribeChannels({
        client,
        id,
        subscriptions: [
          { channel: TREE_CHANNEL_NAME, from: 'start' },
          { channel: main, from: 'start' },
        ],
        approvals: true,
        signal: leave.signal,
      });
      const reading = (async () => {
        for await (const frame of frames) {
          const tree = treeChannelEntrySchema.safeParse(frame);
          const entry = channelEntrySchema.safeParse(frame);

          if (entry.success && entry.data.type === 'item' && entry.data.item.kind === 'message') {
            replayed.push(entry.data.item.text);
          }

          if (tree.success && tree.data.type === 'approval_requested') {
            const approval = tree.data.request.id;

            answered.push(approval);
            answers.push(
              client.send('answerApproval', {
                id,
                approval,
                body: { response: { decision: 'approve' } },
              }),
            );
          }
        }
      })();

      // The prompt only ends once the approval was answered, so what was heard is final here.
      for await (const _heard of runOnChannels({ client, id, text: 'go' }));
      await Promise.all(answers);
      leave.abort();
      await reading;

      expect(replayed).toContain(separators);
      expect(answered).toHaveLength(1);
    } finally {
      // A failure above must not leave the connection reconnecting to a server that is closing.
      leave.abort();
      await api.conversations.closeAll();
    }
  });
});
