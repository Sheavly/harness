import { now } from '@sheavly/core/clock/clock.helper';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readStoredLog } from '../../sessions/stored-log.helper.js';
import { firstEntryOf } from '../migration-source.helper.js';
import type { AgentChannel, ExistingTree } from './pre-channel-existing.types.js';
import { existingTreeEntries } from './pre-channel-existing.utils.js';
import { agentOpeningSchema, openedAgentSchema } from './pre-channel-existing.validator.js';
import type { SessionFallback } from './pre-channel.types.js';

async function* heldEntries(entries: readonly ChannelEntry[]): AsyncGenerator<ChannelEntry> {
  yield* entries;
}

/**
 * Builds the tree channel of a conversation that has agent channels and none for the tree, for
 * `ConversationStore.addChannel`: the sessions its old stream says (read as the restore that falls
 * back to the stream reads it, so a gap in it rejects with a `StoreError`), each as a node named by
 * the channel that already holds its work (`existingTreeEntries`). It reads the stream and the
 * first entry of each agent channel when it is built and writes nothing, so the conversation's
 * channels are never changed and a failure leaves nothing behind.
 */
export class ExistingChannelsTree {
  readonly #store: Pick<ConversationStore, 'legacyStream' | 'channel' | 'channels'>;
  readonly #id: ConversationId;

  constructor(params: {
    store: Pick<ConversationStore, 'legacyStream' | 'channel' | 'channels'>;
    id: ConversationId;
  }) {
    this.#store = params.store;
    this.#id = params.id;
  }

  /**
   * The tree channel, whole. Rejects with a `StoreError` when the stream has a gap or a channel
   * cannot be read, so a damaged channel is not mistaken for one that is not an agent's.
   */
  async build(fallback: SessionFallback): Promise<ExistingTree> {
    const log = await readStoredLog(this.#store.legacyStream(this.#id));
    const { found, unreadable } = await this.#agentChannels();
    const entries = existingTreeEntries({
      sessions: log.sessions,
      released: log.released ?? [],
      channels: found,
      fallback,
      at: now(),
    });

    return {
      tree: { channel: TREE_CHANNEL_NAME, entries: heldEntries(entries) },
      problems: unreadable > 0 ? [{ kind: 'channels_unmatched', count: unreadable }] : [],
    };
  }

  /**
   * Each channel whose first entry opens an agent node, in either form; only that entry is read. An
   * agent channel whose first entry cannot be read as one is counted, never listed: it is not on the
   * tree, and the count is how that is seen.
   */
  async #agentChannels(): Promise<{ found: AgentChannel[]; unreadable: number }> {
    const store = this.#store;
    const id = this.#id;
    const found: AgentChannel[] = [];
    let unreadable = 0;

    for (const channel of await store.channels(id)) {
      if (isConversationChannel(channel)) continue;

      const first = await firstEntryOf(store.channel({ id, channel }).read('start'));
      const opened = openedAgentSchema.safeParse(first);

      if (!opened.success) {
        if (agentOpeningSchema.safeParse(first).success) unreadable += 1;

        continue;
      }

      const { at, node } = opened.data;

      found.push({
        id: nodeIdSchema.parse(channel),
        parent: node.parent,
        startedAt: node.startedAt,
        spawnedBy: node.spawnedBy,
        at,
      });
    }

    return { found, unreadable };
  }
}
