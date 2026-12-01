import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { isWellFormedChannelLog } from '@sheavly/protocol/channel/channel.utils';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { describe, expect, it } from 'vitest';
import { ChannelUnreadableError } from '../../errors/migration.errors.js';
import {
  agent,
  agentLog,
  ev,
  lines,
  runTransform,
  streamOf,
  turnEnd,
} from '../../testing/channel-log.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';
import { transformAgentChannel } from '../channel-transform.helper.js';
import { rewriteSpawnedAt } from '../migration.utils.js';

const started = (id: string) => ev(loopBody.toolStarted(id));
const settled = (id: string) => ev(loopBody.toolResult(id));

describe('entries that stay', () => {
  it('pass through unchanged but for the cursor, and opened gets its format', async () => {
    const old = agentLog([
      { type: 'updated', node: { id: agent(), kind: 'agent' } },
      { type: 'run_started', cause: 'wake', messageId: '11111111-1111-4111-8111-111111111111' },
      ev(loopBody.usage()),
      ev(turnEnd(1)),
      ev(loopBody.runState()),
      ev({ type: 'done', reason: 'completed' }),
      { type: 'closed', state: 'completed' },
    ]);
    const { entries, error } = await runTransform({ entries: old });

    expect(error).toBeUndefined();
    expect(entries[0]).toEqual({ ...old[0], format: ITEM_CHANNEL_FORMAT });
    expect(entries.slice(1)).toEqual(old.slice(1));
  });

  it('keep the order stamp they carry, though the cursors are numbered again', async () => {
    const stamped = agentLog([
      { type: 'updated', node: { id: agent(), kind: 'agent' }, order: 7 },
      ev(loopBody.text('hi')),
      {
        type: 'run_started',
        cause: 'wake',
        messageId: '11111111-1111-4111-8111-111111111111',
        order: 9,
      },
      { type: 'closed', state: 'completed', order: 12 },
    ]);
    const { entries } = await runTransform({ entries: stamped });

    expect(entries.map((entry) => `${entry.type} ${entry.cursor} ${String(entry.order)}`)).toEqual([
      'opened s0 undefined',
      'updated s1 7',
      'item s2 undefined',
      'run_started s3 9',
      'closed s4 12',
    ]);
  });

  it('are numbered again from s0 with no gap, items and a well formed log included', async () => {
    const { entries } = await runTransform({
      entries: agentLog([
        ev(loopBody.text('hi')),
        started('a'),
        ev(loopBody.toolBatch(['a'])),
        ev(turnEnd(1)),
        settled('a'),
        ev(loopBody.reasoning(1)),
        { type: 'closed', state: 'completed' },
      ]),
    });

    expect(entries.map((entry) => entry.cursor)).toEqual(
      entries.map((_, index) => `s${String(index)}`),
    );
    expect(isWellFormedChannelLog(entries)).toBe(true);
    expect(
      entries
        .filter((entry) => entry.type === 'item')
        .every((entry) => nodeItemSchema.safeParse(entry).success),
    ).toBe(true);
  });

  it('keeps an item entry already in the log, which the earlier form does not have', async () => {
    const { entries } = await runTransform({
      entries: agentLog([{ type: 'item', item: { kind: 'message' } }]),
    });

    expect(entries.map((entry) => entry.type)).toEqual(['opened', 'item']);
  });
});

describe('the cursor map', () => {
  const log = () =>
    agentLog([
      ev(loopBody.text('a')), // s1, merged with s2
      ev(loopBody.text('b')), // s2
      started('a'), // s3, dropped
      ev(turnEnd(1)), // s4
      ev(loopBody.toolBatch(['a'])), // s5, dropped
      settled('a'), // s6
      ev(loopBody.usage()), // s7
    ]);

  it('holds the new cursor of each named cursor, and no other', async () => {
    const { result } = await runTransform({ entries: log(), named: ['s0', 's4', 's7'] });

    expect([...result.map]).toEqual([
      ['s0', 's0'],
      ['s4', 's2'],
      ['s7', 's4'],
    ]);
    expect(result.complete).toBe(true);
  });

  it('maps a cursor that does not survive to the first entry written at or after it', async () => {
    const { result } = await runTransform({ entries: log(), named: ['s1', 's2', 's3', 's5'] });

    expect(Object.fromEntries(result.map)).toEqual({
      s1: 's1', // merged: the message item, written before the entry that ended its run
      s2: 's1',
      s3: 's2', // a dropped start: the turn_end after it
      s5: 's3', // a dropped batch: the tool item
    });
  });

  it('leaves a named cursor past the end unmapped and counts it', async () => {
    const { result } = await runTransform({ entries: log(), named: ['s7', 's8', 's900'] });

    expect(result.map.has('s7')).toBe(true);
    expect(result.unmapped).toEqual({ malformed: 0, other_kind: 0, past_end: 2 });
  });

  it('counts a named cursor of the last entry when that entry is dropped and nothing follows', async () => {
    const { result } = await runTransform({
      entries: agentLog([ev(loopBody.usage()), ev(loopBody.toolBatch(['a']))]),
      named: ['s2'],
    });

    expect(result.map.size).toBe(0);
    expect(result.unmapped.past_end).toBe(1);
  });

  it('leaves a byte cursor and a malformed one unmapped and counts them', async () => {
    const { result } = await runTransform({
      entries: log(),
      named: ['b5', 'garbage', 's01', 's-1', ''],
    });

    expect(result.map.size).toBe(0);
    expect(result.unmapped).toEqual({ malformed: 4, other_kind: 1, past_end: 0 });
  });

  it('is complete only after the entries were consumed', async () => {
    const transform = transformAgentChannel({
      channel: agent(),
      entries: streamOf(log()),
      named: new Set(['s7']),
    });

    expect(transform.result()).toMatchObject({ complete: false, written: 0 });

    const iterator = transform.entries[Symbol.asyncIterator]();

    await iterator.next();

    expect(transform.result()).toMatchObject({ complete: false, written: 1 });

    for await (const _entry of { [Symbol.asyncIterator]: () => iterator }) continue;

    expect(transform.result()).toMatchObject({ complete: true, read: 8, written: 5 });
    expect(transform.result().map.get('s7')).toBe('s4');
  });
});

describe('rewriteSpawnedAt', () => {
  const child = (spawnedAt?: unknown): ChannelEntry => ({
    channel: 'child-1',
    cursor: 's0',
    at: 5,
    type: 'opened',
    node: { id: 'child-1', kind: 'agent', parent: agent() },
    ...(spawnedAt !== undefined && { spawnedAt }),
  });
  const map = new Map([['s3', 's2']]);

  it('moves the cursor through the map and keeps the rest of the entry', () => {
    const opened = child({ channel: agent(), cursor: 's3' });
    const rewritten = rewriteSpawnedAt({ opened, map });

    expect(rewritten).toEqual({
      outcome: 'rewritten',
      entry: { ...opened, spawnedAt: { channel: agent(), cursor: 's2' } },
    });
    expect(opened.spawnedAt).toEqual({ channel: agent(), cursor: 's3' });
  });

  it.each([
    ['a cursor the map does not hold', { channel: agent(), cursor: 's9' }],
    ['a cursor of another kind', { channel: agent(), cursor: 'b3' }],
    ['a spawnedAt that holds no cursor', { channel: agent(), cursor: 3 }],
    ['a spawnedAt that is not an object', 's3'],
  ])('leaves %s as it is and says so', (_name, spawnedAt) => {
    const opened = child(spawnedAt);

    expect(rewriteSpawnedAt({ opened, map })).toEqual({ outcome: 'unmapped', entry: opened });
  });

  it('says a root’s opened entry has no spawnedAt', () => {
    const opened = child();

    expect(rewriteSpawnedAt({ opened, map })).toEqual({ outcome: 'absent', entry: opened });
  });
});

describe('a log that cannot be read', () => {
  const good = () => agentLog([ev(loopBody.usage()), ev(loopBody.usage())]);
  const at = (index: number, change: (entry: ChannelEntry) => unknown) =>
    good().map((entry, position) => (position === index ? change(entry) : entry));

  it.each([
    ['an entry that is not an object', at(2, () => 'x'), 'malformed_entry', 2],
    ['a null entry', at(1, () => null), 'malformed_entry', 1],
    ['an entry with no time', at(1, ({ at: _at, ...rest }) => rest), 'malformed_entry', 1],
    [
      'an entry of another channel',
      at(2, (entry) => ({ ...entry, channel: 'other' })),
      'wrong_channel',
      2,
    ],
    ['a first entry that is not opened', good().slice(1), 'not_opened', 0],
    ['a byte cursor first', at(0, (entry) => ({ ...entry, cursor: 'b0' })), 'not_numbered', 0],
    ['a gap in the cursors', at(2, (entry) => ({ ...entry, cursor: 's5' })), 'cursor_order', 2],
    ['a repeated cursor', at(2, (entry) => ({ ...entry, cursor: 's1' })), 'cursor_order', 2],
    [
      'an opened entry past the first',
      at(2, (entry) => ({ ...entry, type: 'opened' })),
      'misplaced_boundary',
      2,
    ],
    [
      'an entry after closed',
      at(1, (entry) => ({ ...entry, type: 'closed' })),
      'misplaced_boundary',
      2,
    ],
    [
      'a channel that already names its form',
      at(0, (entry) => ({ ...entry, format: 1 })),
      'item_form',
      0,
    ],
  ])('is unreadable with %s', async (_name, entries, reason, index) => {
    const { entries: written, result, error } = await runTransform({ entries });

    expect(error).toBeInstanceOf(ChannelUnreadableError);
    expect(error).toMatchObject({ reason, index, channel: agent() });
    expect(result).toMatchObject({ complete: false, unreadable: { reason, index } });
    expect(written.length).toBeLessThanOrEqual(index);
  });

  it('reads an empty log as nothing to write', async () => {
    const { entries, result, error } = await runTransform({ entries: [] });

    expect(error).toBeUndefined();
    expect(entries).toEqual([]);
    expect(result).toMatchObject({ complete: true, read: 0, written: 0, unreadable: undefined });
  });
});

describe('an item the writer’s fit rule refuses', () => {
  it('is counted and the channel goes on with no gap in its cursors', async () => {
    // A name no node may have makes every item entry invalid, whatever its size.
    const channel = 'Not A Node';
    const old = agentLog([
      ev(loopBody.text('lost')),
      ev(loopBody.usage()),
      ev(loopBody.reasoning(1)),
      ev(loopBody.usage()),
    ]).map((entry) => ({ ...entry, channel }));
    const { entries, result, error } = await runTransform({
      entries: old,
      channel,
      named: ['s1', 's3'],
    });

    expect(error).toBeUndefined();
    expect(lines(entries)).toEqual(['opened', 'event usage', 'event usage']);
    expect(entries.map((entry) => entry.cursor)).toEqual(['s0', 's1', 's2']);
    expect(result.dropped.item_refused).toBe(2);
    expect(Object.fromEntries(result.map)).toEqual({ s1: 's1', s3: 's2' });
  });
});

describe('a log of 200,000 entries', () => {
  async function* generated(total: number) {
    await Promise.resolve();
    yield* agentLog([]);

    for (let index = 1; index < total; index += 1) {
      const turn = Math.ceil(index / 6);
      const body = [
        loopBody.text('a'),
        loopBody.text('b'),
        loopBody.toolStarted('c'),
        turnEnd(turn),
        loopBody.toolResult('c'),
        loopBody.usage(),
      ][(index - 1) % 6];

      yield {
        channel: agent(),
        cursor: `s${String(index)}`,
        at: index,
        type: 'event',
        event: { seq: index, ...body },
      };
    }
  }

  // The source is generated one entry at a time and the output is only counted, so nothing here
  // holds the log; the transform's own state is the bounded one the types and the service say.
  it('streams through without being materialized', { timeout: 60_000 }, async () => {
    const total = 200_000;
    const transform = transformAgentChannel({
      channel: agent(),
      entries: generated(total),
      named: new Set(['s1', 's150000']),
    });
    let written = 0;

    for await (const _entry of transform.entries) written += 1;

    expect(written).toBe(133_334);
    expect(transform.result()).toMatchObject({ complete: true, read: total, written });
    expect(transform.result().map.size).toBe(2);
  });
});
