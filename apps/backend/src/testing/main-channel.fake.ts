import { expect, vi } from 'vitest';
import type { createClient } from '@sheavly/client/client/client.helper';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/**
 * Test-only: the whole channel of the first sub-agent of conversation `id` (found on the tree), read
 * from its start to the end of its run: its `done` event, which an idle sub-agent (one whose run
 * completed) leaves as its last entry, or its `closed` entry when it ended. The read of one still
 * running goes on until its run does.
 */
export async function readSubAgentChannel(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
}): Promise<NodeChannelEntry[]> {
  const { client, id } = params;
  const child = (await client.call('getTree', { id })).nodes.find(
    (node) => node.kind === 'agent' && node.parent !== undefined,
  );

  if (!child) throw new Error('the conversation has no sub-agent');

  const entries: NodeChannelEntry[] = [];
  const stop = new AbortController();
  const followed = await followNode({ client, id, node: child.id, signal: stop.signal });

  for await (const entry of followed) {
    entries.push(entry);

    // An idle sub-agent's channel stays open for its next run, so the read ends with this run's end.
    if (entry.type === 'event' && entry.event.type === 'done') stop.abort();
  }

  return entries;
}

/**
 * Test-only: a UI that joins conversation `id` late and follows its main agent's channel from
 * `now`, as a second window does: `entries` fills with what is written from then on. Resolves once
 * the backend has accepted the subscription. `stop` leaves the channel and waits for the follower
 * to end; it rejects with what the channel failed with.
 */
export async function followMainFromNow(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
}) {
  const { client, id } = params;
  const main = (await client.call('getTree', { id })).nodes.find(
    (node) => node.kind === 'agent' && node.parent === undefined,
  );

  if (!main) throw new Error('the conversation has no main agent');

  const leave = new AbortController();
  const entries: NodeChannelEntry[] = [];
  const followed = await followNode({
    client,
    id,
    node: main.id,
    from: 'now',
    signal: leave.signal,
  });
  const following = (async () => {
    for await (const entry of followed) entries.push(entry);
  })();

  const stop = async (): Promise<void> => {
    leave.abort();
    await following;
  };

  return {
    entries,
    stop,
    /** Waits until the channel says a run ended (a `done` entry), then leaves it. */
    stopAfterRun: async (): Promise<void> => {
      await vi.waitFor(() => {
        expect(entries.some((entry) => entry.type === 'event' && entry.event.type === 'done')).toBe(
          true,
        );
      });
      await stop();
    },
  };
}
