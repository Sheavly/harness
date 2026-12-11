import type { createClient } from '@sheavly/client/client/client.helper';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { MAX_TAIL, MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import type { LiveEntry, SourcePort } from '@sheavly/ui-runtime/live/live.types';

type Client = ReturnType<typeof createClient>;

/**
 * Follows `node`'s channel from its tail, and yields what a source delivers of it. A refusal, a
 * failed channel and a lost stream throw, which the runtime shows as a failed source; an abort of
 * `signal` ends it quietly.
 */
async function* channelOf(params: {
  client: Client;
  id: ConversationId;
  node: string;
  from: string;
  signal: AbortSignal;
}): AsyncGenerator<NodeChannelEntry> {
  const { client, id, node, from, signal } = params;

  yield* await followNode({ client, id, node: nodeIdSchema.parse(node), from, signal });
}

/**
 * Whether `node` has output to follow. Only a command or a service does, and a tail counts bytes of
 * it; on any other node (an agent's or an extension's channel) it counts entries, so asking one for
 * 64 KiB would have the server send up to 65,536 entries that are discarded, and following it would
 * read events that are never output. The kind is read from the tree as it stands; a node the tree
 * does not hold (yet) is followed as a command, and a node that does not exist is refused when its
 * channel is asked for. One request for each source that starts.
 */
async function hasOutput(params: {
  client: Client;
  id: ConversationId;
  node: string;
  signal: AbortSignal;
}): Promise<boolean> {
  const { client, id, node, signal } = params;
  const tree = await client.call('getTree', { id, signal });
  const kind = tree.nodes.find((candidate) => candidate.id === node)?.kind;

  return kind === undefined || kind === 'command' || kind === 'service';
}

/**
 * The live sources of conversation `id` as the runtime reads them: a node's output and an
 * extension node's entries, followed through the node's channel. Output is read from its last
 * `MAX_TAIL_BYTES` (a partial first line is possible) of a command or a service, and a node of
 * another kind has none (the source ends at once, with no lines); entries from their last
 * `MAX_TAIL`. Each chunk of output is encoded once, as the whole characters it carries.
 */
export function sourcePortOf(params: { client: Client; id: ConversationId }): SourcePort {
  const { client, id } = params;

  return {
    async *nodeOutput({ node, signal }) {
      if (!(await hasOutput({ client, id, node, signal }))) return;

      const encoder = new TextEncoder();
      const from = `tail:${String(MAX_TAIL_BYTES)}`;

      for await (const entry of channelOf({ client, id, node, from, signal })) {
        if (entry.type === 'output') yield encoder.encode(entry.text);
      }
    },
    async *nodeEntries({ node, types, signal }): AsyncGenerator<LiveEntry> {
      const from = `tail:${String(MAX_TAIL)}`;

      for await (const entry of channelOf({ client, id, node, from, signal })) {
        // Entries of an extension are `<extension>.<name>`; the built-in ones have no dot.
        if (!entry.type.includes('.') || !('text' in entry)) continue;

        if (types && !types.includes(entry.type)) continue;

        yield { type: entry.type, text: entry.text };
      }
    },
  };
}
