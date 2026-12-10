import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { cursorKind, cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeInfoSchema } from '@sheavly/protocol/node/node.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { hasKnownFormat } from './lost-channels.helper.js';
import { RESUMED_TAIL_ENTRIES } from './nodes.constants.js';
import type { AgentNodeView, ResumedAgentChannel } from './nodes.types.js';

/** A failure that says why `channel` cannot be gone on from. */
function cannotGoOn(params: { channel: string; why: string }): { failure: StoreError } {
  return {
    failure: new StoreError({
      reason: 'invalid',
      message: `The stored channel of node ${params.channel} cannot be gone on from: ${params.why}`,
    }),
  };
}

/**
 * Where agent channel `channel` stands, from what the store says of it (`head`) without reading its
 * entries: the position of its next entry, how many it holds and its newest cursor. A channel that
 * holds nothing, ends in `closed`, counts bytes (an agent's is numbered), or is of a form this
 * release does not know cannot be gone on from, and is a failure instead. Throws what the store does.
 */
async function resumedAgentChannel(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  channel: string;
}): Promise<ResumedAgentChannel> {
  const { store, id, channel } = params;
  const log = store.channel({ id, channel });
  const { count, newest } = await log.head();

  if (!newest) return cannotGoOn({ channel, why: 'it holds nothing' });

  if (newest.type === 'closed') return cannotGoOn({ channel, why: 'it ends in closed' });

  if (cursorKind(newest.cursor) !== 'sequence') {
    return cannotGoOn({ channel, why: 'it is not a numbered channel' });
  }

  if (!(await hasKnownFormat(log))) return cannotGoOn({ channel, why: 'it is of an unknown form' });

  const node = await newestStoredNode(log);

  return {
    next: cursorNumber(newest.cursor) + 1,
    written: count,
    stored: newest.cursor,
    ...(node && { node }),
  };
}

const isAgentNode = (node: { kind: string }): node is AgentNodeView => node.kind === 'agent';

/**
 * The agent as the newest `opened` or `updated` entry among the last `RESUMED_TAIL_ENTRIES` of
 * `log` holds it; none when there is no such entry in that tail or its node cannot be read, which
 * a reopen then treats as an agent it knows nothing of. Throws what the store does.
 */
async function newestStoredNode(
  log: ReturnType<ConversationStore['channel']>,
): Promise<AgentNodeView | undefined> {
  let found: AgentNodeView | undefined;

  for await (const entry of log.read({ tail: RESUMED_TAIL_ENTRIES })) {
    if (entry.type !== 'opened' && entry.type !== 'updated') continue;

    const parsed = nodeInfoSchema.safeParse(entry.node);

    found = parsed.success && isAgentNode(parsed.data) ? parsed.data : undefined;
  }

  return found;
}

/**
 * The stored channels of the agents `nodes` names, for a reopened conversation to go on with
 * (`NodeChannelStorage.resumedAgents`): one small read each, never the channel. Call it once the
 * stored agent channels are in the item form. A channel the store fails on, or that cannot be gone
 * on from, is a failure in its entry and not an error here: the conversation still reopens.
 */
export async function readStoredAgentChannels(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  nodes: Iterable<NodeId>;
}): Promise<Map<NodeId, ResumedAgentChannel>> {
  const { store, id, nodes } = params;
  const resumed = new Map<NodeId, ResumedAgentChannel>();

  for (const node of nodes) {
    try {
      resumed.set(node, await resumedAgentChannel({ store, id, channel: node }));
    } catch (caughtError) {
      if (!(caughtError instanceof StoreError)) throw caughtError;

      resumed.set(node, { failure: caughtError });
    }
  }

  return resumed;
}
