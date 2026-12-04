import { describe, expect, it } from 'vitest';
import { agentUpdated, stamped, treeEntry } from '@sheavly/client/testing/frames.fake';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { mergeEntries } from '../channel-merge.helper.js';
import type { ReplayEntry } from '../replay.types.js';

/**
 * An entry of `channel` at cursor `s<n>` (1 or more: the channel's opening is `s0`), with the
 * stamp and the time given; with none it is as a release before stamping stored it.
 */
function entry(params: { channel: string; n: number; order?: number; at?: number }): ReplayEntry {
  const { channel, n, order, at } = params;
  const stamp = { ...(order !== undefined && { order }), ...(at !== undefined && { at }) };

  if (channel === 'tree') {
    const note = treeEntry({ n, type: 'queue_changed', fields: { queued: [] } });

    return treeChannelEntrySchema.parse(stamped({ entry: note, ...stamp }));
  }

  return channelEntrySchema.parse(stamped({ entry: agentUpdated({ name: channel, n }), ...stamp }));
}

/** A source that holds `entries`, counts what was pulled from it and whether it was closed. */
function counting(entries: readonly ReplayEntry[]) {
  let pulled = 0;
  let closed = false;

  return {
    pulled: () => pulled,
    closed: () => closed,
    source: {
      next: (): Promise<IteratorResult<ReplayEntry>> => {
        const next = entries[pulled];

        pulled += 1;

        return Promise.resolve(
          next === undefined ? { done: true, value: undefined } : { done: false, value: next },
        );
      },
      return: (): Promise<IteratorResult<ReplayEntry>> => {
        closed = true;

        return Promise.resolve({ done: true, value: undefined });
      },
    },
  };
}

async function merged(...lists: ReplayEntry[][]): Promise<ReplayEntry[]> {
  const out: ReplayEntry[] = [];

  for await (const each of mergeEntries(lists.map((list) => counting(list).source))) {
    out.push(each);
  }

  return out;
}

const names = (entries: readonly ReplayEntry[]) =>
  entries.map(({ channel, cursor }) => `${channel}:${cursor}`);

/** `count` entries of `channel`, numbered from 1, whose stamps come from `order`. */
const channelOf = (params: { channel: string; count: number; order: (n: number) => number }) =>
  Array.from({ length: params.count }, (_, index) =>
    entry({ channel: params.channel, n: index + 1, order: params.order(index + 1) }),
  );

describe('mergeEntries', () => {
  it('puts the entries of several channels in the order they were written', async () => {
    const out = await merged(
      [entry({ channel: 'a1', n: 1, order: 1 }), entry({ channel: 'a1', n: 2, order: 4 })],
      [entry({ channel: 'tree', n: 1, order: 2 }), entry({ channel: 'tree', n: 2, order: 3 })],
      [entry({ channel: 'a2', n: 1, order: 5 })],
    );

    expect(names(out)).toEqual(['a1:s1', 'tree:s1', 'tree:s2', 'a1:s2', 'a2:s1']);
  });

  it('is what sorting every entry with compareEntryOrder gives, when each channel is in order', async () => {
    const lists = ['a1', 'a2', 'c3', 'tree'].map((channel, index) =>
      channelOf({ channel, count: 6, order: (n) => 1 + ((n * 7 + index * 3) % 5) + n * 5 }),
    );
    const out = await merged(...lists);

    expect(names(out)).toEqual(names(lists.flat().toSorted((a, b) => compareEntryOrder({ a, b }))));
  });

  it('puts an entry with no stamp before every stamped one, the older by time first', async () => {
    const out = await merged(
      [entry({ channel: 'a1', n: 1, order: 1, at: 1 }), entry({ channel: 'a1', n: 2, order: 2 })],
      [entry({ channel: 'tree', n: 1, at: 90 }), entry({ channel: 'tree', n: 2, at: 95 })],
      [entry({ channel: 'a2', n: 1, at: 50 })],
    );

    expect(names(out)).toEqual(['a2:s1', 'tree:s1', 'tree:s2', 'a1:s1', 'a1:s2']);
  });

  it('orders equal stamps by time, then channel name, then cursor, as compareEntryOrder says', async () => {
    const out = await merged(
      [
        entry({ channel: 'tree', n: 1, order: 7, at: 20 }),
        entry({ channel: 'tree', n: 2, order: 7, at: 20 }),
      ],
      [entry({ channel: 'a2', n: 1, order: 7, at: 20 })],
      [entry({ channel: 'a1', n: 1, order: 7, at: 30 })],
    );

    expect(names(out)).toEqual(['a2:s1', 'tree:s1', 'tree:s2', 'a1:s1']);
  });

  it('merges one channel, and none, as they are', async () => {
    const only = channelOf({ channel: 'a1', count: 2, order: (n) => n });

    expect(await merged(only)).toEqual(only);
    expect(await merged()).toEqual([]);
    expect(await merged([], only)).toEqual(only);
  });

  it('holds one entry per channel: it pulls the next of a channel only when its last was yielded', async () => {
    const lists = ['a1', 'a2', 'tree'].map((channel) =>
      channelOf({ channel, count: 50, order: (n) => n * 3 + channel.length }),
    );
    const sources = lists.map((list) => counting(list));
    const out: ReplayEntry[] = [];

    for await (const each of mergeEntries(sources.map(({ source }) => source))) {
      out.push(each);

      const pulled = sources.reduce((sum, one) => sum + one.pulled(), 0);

      // Each channel's first entry was pulled before the first yield, and one more is read at
      // most, to refill the channel the last entry came from: never a run of entries ahead.
      expect(pulled).toBeLessThanOrEqual(out.length + sources.length);
    }

    expect(out).toHaveLength(150);
  });

  it('reads no more of a channel once the reader stops, and closes every source', async () => {
    const sources = [
      counting(channelOf({ channel: 'a1', count: 100, order: (n) => n * 2 })),
      counting(channelOf({ channel: 'tree', count: 100, order: (n) => n * 2 + 1 })),
    ];

    for await (const _each of mergeEntries(sources.map(({ source }) => source))) {
      break;
    }

    expect(sources.map((one) => one.pulled())).toEqual([1, 1]);
    expect(sources.every((one) => one.closed())).toBe(true);
  });
});
