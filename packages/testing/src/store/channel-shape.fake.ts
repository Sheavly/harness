import { z } from 'zod';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { collect } from '../fetch/fake-fetch.fake.js';

const shapeSchema = z.array(z.object({ channel: z.string(), entries: z.array(z.unknown()) }));

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

/** Test-only: a conversation's channels as a comparison reads them: each channel's name and entries. */
type ChannelShape = { channel: string; entries: unknown[] }[];

/** The write order of a channel's first entry: where the channel stands among the others. */
function orderOf(entries: readonly ChannelEntry[]): number {
  const order = entries[0]?.order;

  return typeof order === 'number' ? order : Number.MAX_SAFE_INTEGER;
}

/**
 * Test-only: what conversation `id` holds in its channels, with every id (a node's, a session's,
 * an item's) replaced by its number in the order the ids appear, the tree first and then the other
 * channels in the order of their first entry's write order. A migration mints some ids at random,
 * so two conversions of one stream are equal when they are equal but for the names of those ids.
 */
export async function channelShapeOf(params: {
  store: Pick<ConversationStore, 'channel' | 'channels'>;
  id: ConversationId;
}): Promise<ChannelShape> {
  const { store, id } = params;
  const read = await Promise.all(
    (await store.channels(id)).map(async (channel) => ({
      channel,
      entries: await collect(store.channel({ id, channel }).read()),
    })),
  );
  const ordered = read.toSorted((a, b) => {
    if (a.channel === 'tree') return -1;

    if (b.channel === 'tree') return 1;

    return orderOf(a.entries) - orderOf(b.entries);
  });
  const numbered = new Map<string, number>();
  const text = JSON.stringify(ordered).replace(UUID, (found) => {
    const known = numbered.get(found) ?? numbered.size;

    numbered.set(found, known);

    return `<id ${String(known)}>`;
  });

  return shapeSchema.parse(JSON.parse(text));
}

/** Test-only: the kinds of entry each channel holds, counted: the shape without the values. */
export function entryKindCounts(shape: ChannelShape): Record<string, number>[] {
  return shape.map(({ entries }) => {
    const counts: Record<string, number> = {};

    for (const entry of entries) {
      const type = typeof entry === 'object' && entry !== null && 'type' in entry ? entry.type : '';
      const key = typeof type === 'string' ? type : '';

      counts[key] = (counts[key] ?? 0) + 1;
    }

    return counts;
  });
}
