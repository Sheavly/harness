import { describe, expect, it } from 'vitest';
import { treeChannelEntrySchema } from '../../tree/tree.validator.js';
import { usageChannelEntrySchema } from '../../usage/usage-channel.validator.js';
import type { EntryPlace } from '../channel.types.js';
import { compareEntryOrder } from '../channel.utils.js';
import { channelEntrySchema, channelLogSchema } from '../channel.validator.js';

const MESSAGE = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const FIGURES = {
  calls: 1,
  inputTokens: 3,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estimatedCostUsd: 0.01,
  missingUsageCalls: 0,
  unpricedCalls: 0,
  incomplete: false,
};

const agentEntry = (more: object = {}) => ({
  channel: 'agent-1',
  cursor: 's3',
  at: 5,
  type: 'run_started',
  cause: 'wake',
  messageId: MESSAGE,
  ...more,
});
const treeEntry = (more: object = {}) => ({
  channel: 'tree',
  cursor: 's1',
  at: 5,
  type: 'queue_changed',
  queued: [],
  ...more,
});
const usageEntry = (more: object = {}) => ({
  channel: 'usage',
  cursor: 's1',
  at: 5,
  type: 'node_usage',
  usage: { ...FIGURES, node: 'agent-1' },
  total: FIGURES,
  ...more,
});

describe('the order stamp on a durable entry', () => {
  it.each([
    ['an agent channel’s entry', channelEntrySchema, agentEntry],
    ['a tree entry', treeChannelEntrySchema, treeEntry],
    ['a usage entry', usageChannelEntrySchema, usageEntry],
  ])('is optional on %s', (_name, schema, build) => {
    expect(schema.safeParse(build()).success).toBe(true);

    const stamped = schema.safeParse(build({ order: 0 }));

    expect(stamped.success).toBe(true);
    expect(stamped.data).toMatchObject({ order: 0 });
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '3', null])('refuses %s', (order) => {
    expect(channelEntrySchema.safeParse(agentEntry({ order })).success).toBe(false);
    expect(treeChannelEntrySchema.safeParse(treeEntry({ order })).success).toBe(false);
    expect(usageChannelEntrySchema.safeParse(usageEntry({ order })).success).toBe(false);
  });

  it('is not required to be present as undefined', () => {
    expect(channelEntrySchema.safeParse(agentEntry({ order: undefined })).success).toBe(false);
  });

  it('is kept by the shape check of a whole channel log', () => {
    const log = [
      { channel: 'tree', cursor: 's0', at: 1, type: 'opened', order: 4 },
      { channel: 'tree', cursor: 's1', at: 2, type: 'closed', order: 9 },
    ];

    expect(channelLogSchema.parse(log)).toEqual(log);
  });

  it('is read by a client that does not know a later field: the entry still parses, the field dropped', () => {
    const parsed = channelEntrySchema.parse(agentEntry({ order: 2, later: true }));

    expect(parsed).not.toHaveProperty('later');
    expect(parsed).toMatchObject({ order: 2 });
  });
});

const place = (more: Partial<EntryPlace> = {}): EntryPlace => ({
  channel: 'tree',
  cursor: 's1',
  at: 10,
  ...more,
});
const sorted = (entries: EntryPlace[]) => entries.toSorted((a, b) => compareEntryOrder({ a, b }));

describe('compareEntryOrder', () => {
  it('orders two stamped entries by their order, whatever their channels, times and cursors', () => {
    const first = place({ channel: 'usage', cursor: 's9', at: 99, order: 3 });
    const second = place({ channel: 'agent-1', cursor: 's0', at: 1, order: 4 });

    expect(compareEntryOrder({ a: first, b: second })).toBeLessThan(0);
    expect(compareEntryOrder({ a: second, b: first })).toBeGreaterThan(0);
    expect(compareEntryOrder({ a: first, b: first })).toBe(0);
  });

  it('puts a stamped entry with an earlier time after its later-stamped rival in order, not time', () => {
    const early = place({ at: 5, order: 8 });
    const late = place({ channel: 'agent-1', at: 20, order: 7 });

    expect(sorted([early, late])).toEqual([late, early]);
  });

  it('takes an entry with no stamp as older than any stamped one, even with a later time', () => {
    const old = place({ at: 500 });
    const stamped = place({ channel: 'agent-1', at: 1, order: 0 });

    expect(compareEntryOrder({ a: old, b: stamped })).toBeLessThan(0);
    expect(compareEntryOrder({ a: stamped, b: old })).toBeGreaterThan(0);
  });

  it.each([
    ['no stamp', undefined],
    ['an equal stamp', 4],
    ['an equal stamp at the limit', Number.MAX_SAFE_INTEGER],
  ])('orders entries with %s by time, then channel name, then cursor', (_name, order) => {
    const stamp = order === undefined ? {} : { order };
    const byTime = [place({ at: 3, ...stamp }), place({ at: 2, channel: 'zzz', ...stamp })];
    const byChannel = [
      place({ channel: 'tree', ...stamp }),
      place({ channel: 'agent-1', ...stamp }),
    ];
    const same = place({ cursor: 's10', ...stamp });
    const byCursor = [same, place({ cursor: 's9', ...stamp })];

    expect(sorted(byTime).map(({ at }) => at)).toEqual([2, 3]);
    expect(sorted(byChannel).map(({ channel }) => channel)).toEqual(['agent-1', 'tree']);
    expect(sorted(byCursor).map(({ cursor }) => cursor)).toEqual(['s9', 's10']);
    expect(compareEntryOrder({ a: same, b: same })).toBe(0);
  });

  it('sorts a log of old entries followed by stamped ones as it was written', () => {
    const entries = [
      place({ channel: 'agent-1', cursor: 's1', at: 30, order: 1 }),
      place({ channel: 'tree', cursor: 's1', at: 12 }),
      place({ channel: 'tree', cursor: 's2', at: 40, order: 0 }),
      place({ channel: 'agent-1', cursor: 's0', at: 11 }),
    ];

    expect(sorted(entries).map(({ channel, cursor }) => `${channel}:${cursor}`)).toEqual([
      'agent-1:s0',
      'tree:s1',
      'tree:s2',
      'agent-1:s1',
    ]);
  });
});
