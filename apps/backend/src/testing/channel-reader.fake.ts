import { subscribeChannels } from '@sheavly/client/client/subscribe.helper';
import type { createClient } from '@sheavly/client/client/client.helper';
import { ChannelFailedError, RefusedError } from '@sheavly/client/errors/client.errors';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import type { ChannelReader, Heard } from './testing.types.js';

type NodeInfo = TreeView['nodes'][number];

/** How often, and how many times, a node's channel is asked for while the backend has not written it. */
const NOT_WRITTEN_ATTEMPTS = 80;
const NOT_WRITTEN_PAUSE_MS = 25;

/**
 * `followNode`, asked again while the backend says the channel is not there: the tree tells of a
 * node a moment before the node's channel is written, so a reader that follows at once may be
 * early. Any other refusal, and a channel still missing after the attempts, is thrown.
 */
async function followWhenWritten(params: Parameters<typeof followNode>[0]) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await followNode(params);
    } catch (caughtError) {
      const early = caughtError instanceof RefusedError && caughtError.code === 'not_found';

      if (!early || attempt >= NOT_WRITTEN_ATTEMPTS) throw caughtError;

      await new Promise((resolve) => setTimeout(resolve, NOT_WRITTEN_PAUSE_MS));
    }
  }
}

/**
 * Test-only: follows conversation `id` through its subscriptions, as a front end does: the tree
 * channel from its start, and the channel of each agent the tree names, each from its start,
 * opened when the tree tells of the agent. A command's output is read with `followNode`, as it is
 * bytes and no run. Resolves once the server has accepted the tree's subscription, so a prompt sent
 * after it is heard from its first entry; what came before is replayed. The reader holds one
 * connection per agent, so it is for a test's few nodes.
 */
export async function readChannels(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
}): Promise<ChannelReader> {
  const { client, id } = params;
  const stop = new AbortController();
  const heard: Heard[] = [];
  const followed = new Set<string>();
  const waiting = new Set<() => void>();
  let failure: unknown;
  const wake = () => {
    for (const check of [...waiting]) check();
  };
  const hear = (what: Heard) => {
    heard.push(what);
    wake();
  };
  const fail = (caughtError: unknown) => {
    // Leaving is not a failure.
    if (stop.signal.aborted) return;

    failure = caughtError;
    wake();
  };
  const follow = (node: NodeInfo) => {
    if (followed.has(node.id)) return;

    followed.add(node.id);
    void (async () => {
      const entries = await followWhenWritten({
        client,
        id,
        node: node.id,
        signal: stop.signal,
        onLive: (frame) => hear({ kind: 'live', frame }),
      });

      for await (const entry of entries) hear({ kind: 'entry', entry });
    })().catch(fail);
  };
  const frames = await subscribeChannels({
    client,
    id,
    subscriptions: [{ channel: TREE_CHANNEL_NAME, from: 'start' }],
    signal: stop.signal,
  });

  void (async () => {
    for await (const frame of frames) {
      const entry = treeChannelEntrySchema.safeParse(frame);

      if (entry.success) {
        hear({ kind: 'entry', entry: entry.data });

        if (entry.data.type === 'node_opened' && entry.data.node.kind === 'agent') {
          follow(entry.data.node);
        }
      } else if (frame.type === 'end' && frame.reason === 'failed') {
        // The tree is what every other channel is learned from: without it the reader is blind.
        throw new ChannelFailedError({ channel: frame.channel });
      }
    }
  })().catch(fail);

  return {
    heard,
    at: (index) =>
      new Promise<Heard>((resolve, reject) => {
        const check = () => {
          const found = heard[index];

          if (found === undefined && failure === undefined && !stop.signal.aborted) return;

          waiting.delete(check);

          if (found === undefined) {
            reject(failure instanceof Error ? failure : new Error('the reader was stopped'));
          } else {
            resolve(found);
          }
        };

        waiting.add(check);
        check();
      }),
    stop: () => {
      stop.abort();
      wake();
    },
  };
}
