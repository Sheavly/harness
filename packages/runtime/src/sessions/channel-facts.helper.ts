import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelLog, ConversationStore } from '@sheavly/core/store/store.types';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { RESTORE_READ_BATCH, RESTORE_TAIL_WINDOWS } from '../nodes/nodes.constants.js';
import type { ChannelFacts } from './sessions.types.js';

/**
 * What the newest `window` entries of one channel say: the last usage report that is not a
 * summary's, and the last entry with a user message. `whole` is whether the channel held no more
 * than the window, so reading further back finds nothing. Streams the entries, keeping only what it
 * found, so memory does not grow with the window.
 */
async function scanTail(params: {
  log: ChannelLog;
  window: number;
}): Promise<{ facts: ChannelFacts; whole: boolean; count: number }> {
  const facts: ChannelFacts = {};
  let count = 0;

  for await (const stored of params.log.read({ tail: params.window })) {
    count += 1;

    const parsed = channelEntrySchema.safeParse(stored);

    // A damaged entry says nothing: the reopen goes on without it.
    if (!parsed.success) continue;

    const entry = parsed.data;

    if ('messageId' in entry && entry.messageId) facts.messageId = entry.messageId;

    if (entry.type === 'event' && entry.event.type === 'usage') {
      const { usage } = entry.event;

      if (usage.purpose !== 'summary') facts.usage = { tokens: usage.tokens ?? undefined };
    }
  }

  return { facts, whole: count < params.window, count };
}

/**
 * Fills what `facts` still lacks from `log`, reading growing windows from its end. Says whether the
 * log held any entry: a store reads a channel it has no file for as an empty one.
 */
async function completeFromChannel(params: {
  log: ChannelLog;
  facts: ChannelFacts;
}): Promise<boolean> {
  const { log, facts } = params;
  let held = false;

  for (const window of RESTORE_TAIL_WINDOWS) {
    const found = await scanTail({ log, window });

    held ||= found.count > 0;
    facts.usage ??= found.facts.usage;
    facts.messageId ??= found.facts.messageId;

    if (found.whole || (facts.usage && facts.messageId)) break;
  }

  return held;
}

/**
 * What the channels of one session (`nodes`, newest first: a reopened session is several) say of
 * its last usage report and its last user message. The newest channel is read first, in growing
 * windows from its end until both are found or the channel is read whole, then the one before it
 * for what is still missing. A store that cannot read a channel leaves what it holds unknown, and
 * says so (`unknown`): the facts found before it failed are kept. So is a session none of whose
 * channels holds an entry: a channel the store has no file for reads as empty, not as an error.
 */
async function factsOfSession(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  nodes: readonly NodeId[];
}): Promise<{ facts: ChannelFacts; unknown: boolean }> {
  const { store, id } = params;
  const facts: ChannelFacts = {};
  let held = false;

  try {
    for (const node of params.nodes) {
      held =
        (await completeFromChannel({ log: store.channel({ id, channel: node }), facts })) || held;

      if (facts.usage && facts.messageId) break;
    }
  } catch (caughtError) {
    if (!(caughtError instanceof StoreError)) throw caughtError;

    return { facts, unknown: true };
  }

  return { facts, unknown: !held };
}

/**
 * The channel facts of each session in `nodesOf`, `RESTORE_READ_BATCH` sessions at a time, and how
 * many sessions' channels the store could not read (`unknown`). Reads the end of each channel and
 * no channel whole.
 */
export async function readChannelFacts(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  nodesOf: ReadonlyMap<SessionId, readonly NodeId[]>;
}): Promise<{ facts: Map<SessionId, ChannelFacts>; unknown: number }> {
  const { store, id } = params;
  const sessions = [...params.nodesOf];
  const facts = new Map<SessionId, ChannelFacts>();
  let unknown = 0;

  for (let start = 0; start < sessions.length; start += RESTORE_READ_BATCH) {
    const batch = sessions.slice(start, start + RESTORE_READ_BATCH);
    const read = await Promise.all(
      batch.map(async ([session, nodes]) => ({
        session,
        found: await factsOfSession({ store, id, nodes }),
      })),
    );

    for (const { session, found } of read) {
      facts.set(session, found.facts);
      if (found.unknown) unknown += 1;
    }
  }

  return { facts, unknown };
}
