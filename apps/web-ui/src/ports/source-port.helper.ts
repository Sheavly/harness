import { followFrames } from '@sheavly/client/live/follow-frames.helper';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_TAIL, MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import type { LiveEntry, SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { OUTPUT_KINDS } from './ports.constants.js';
import type { WebClient } from './ports.types.js';

/** What a source follows: a node of the conversation, until `signal` aborts. */
type Channel = { client: WebClient; id: ConversationId; node: string; signal: AbortSignal };

/**
 * The last `last` of the node's channel (bytes of output for a command or a service, entries for
 * any other node), and so from where a page that opens late starts. A refusal, a failed channel
 * and a lost stream throw, which the runtime shows as a failed source; an abort of `signal` ends
 * it quietly.
 */
async function* entriesFrom(params: Channel & { last: number }): AsyncGenerator<NodeChannelEntry> {
  const { client, id, node, signal, last } = params;
  const from = `tail:${String(last)}`;

  yield* await followNode({ client, id, node: nodeIdSchema.parse(node), from, signal });
}

/**
 * Whether the node has output to follow. Only a command or a service does, and a tail counts bytes
 * of it: on a node of any other kind it counts entries, so asking for 64 KiB of one would have the
 * server send thousands of entries that are thrown away. The kind is read from the tree as it
 * stands; a node the tree does not hold yet is followed as a command, and one that does not exist
 * is refused when its channel is asked for. One request for each source that starts.
 */
async function hasOutput(channel: Channel): Promise<boolean> {
  const { nodes } = await channel.client.call('getTree', {
    id: channel.id,
    signal: channel.signal,
  });
  const known = nodes.find(({ id }) => id === channel.node);

  return known === undefined || OUTPUT_KINDS.some((kind) => kind === known.kind);
}

/** The chunks of a command's or a service's output, each encoded once; none for another kind of node. */
async function* outputOf(channel: Channel): AsyncGenerator<Uint8Array> {
  if (!(await hasOutput(channel))) return;

  const encoder = new TextEncoder();

  for await (const entry of entriesFrom({ ...channel, last: MAX_TAIL_BYTES })) {
    if (entry.type === 'output') yield encoder.encode(entry.text);
  }
}

/**
 * What an extension entry says to a log, or nothing for an entry that is not one of the types
 * asked for. An extension's entries are `<extension>.<name>`; the built-in ones have no dot.
 */
function liveEntryOf(params: {
  entry: NodeChannelEntry;
  types: readonly string[] | undefined;
}): LiveEntry | undefined {
  const { entry, types } = params;

  if (!entry.type.includes('.') || !('text' in entry)) return undefined;

  return types && !types.includes(entry.type) ? undefined : { type: entry.type, text: entry.text };
}

/** The entries an extension node wrote, of the types asked for (all of them when none are). */
async function* entriesOf(
  params: Channel & { types: readonly string[] | undefined },
): AsyncGenerator<LiveEntry> {
  const { types, ...channel } = params;

  for await (const entry of entriesFrom({ ...channel, last: MAX_TAIL })) {
    const live = liveEntryOf({ entry, types });

    if (live) yield live;
  }
}

/**
 * The live sources of conversation `id`, as the runtime reads them through the client: a command's
 * or a service's output (its last `MAX_TAIL_BYTES`, so the first line may be partial; a node of
 * another kind has none and its source ends at once) and an extension node's entries (their last
 * `MAX_TAIL`, of the types asked for) and an extension's live frames (the client's `followFrames`,
 * which never reconnects: a lost stream is failed, and following it again starts afresh). What
 * arrives is untrusted and the runtime treats it so.
 */
export function sourcePortOf(params: { client: WebClient; id: ConversationId }): SourcePort {
  const { client, id } = params;

  return {
    nodeOutput: ({ node, signal }) => outputOf({ client, id, node, signal }),
    nodeEntries: ({ node, types, signal }) => entriesOf({ client, id, node, signal, types }),
    frames: ({ streams, signal }) => followFrames({ client, id, streams: [...streams], signal }),
  };
}
