import { describe, expect, it } from 'vitest';
import { CATALOGUE_VERSION } from '../../view/catalogue.constants.js';
import { MAX_VIEWS_PER_CONVERSATION } from '../../views/views.constants.js';
import {
  nestedStack,
  rawPatch,
  rawPut,
  sampleRoot,
  stamp,
} from '../../views/testing/views-fixtures.fake.js';
import {
  END_EVENT,
  HEAD_EVENT,
  MAX_TAIL,
  REPLAYED_EVENT,
  SNAPSHOT_EVENT,
} from '../subscription.constants.js';
import {
  KNOWN_FRAME_TYPES,
  isUnknownFrameType,
  subscribeFrameSchema,
  subscribeRequestSchema,
} from '../subscription.validator.js';

const asks = (from: string, more: object = {}) => ({
  subscriptions: [{ channel: 'views', from }],
  ...more,
});
const accepts = (value: unknown) => subscribeRequestSchema.safeParse(value).success;
const isFrame = (value: unknown) => subscribeFrameSchema.safeParse(value).success;

const opened = { ...stamp(0), type: 'opened', catalogue: CATALOGUE_VERSION };
const removed = {
  ...stamp(3),
  type: 'view_removed',
  owner: { by: 'extension', extension: 'build' },
  key: 'main',
  reason: 'removed',
};
const record = (key: string) => ({
  owner: { by: 'extension', extension: 'build' },
  key,
  surface: 'transcript',
  rev: 1,
  root: sampleRoot(),
  placedAt: 4,
});
const snapshot = (views: unknown[] = [record('main')]) => ({
  ...stamp(5),
  type: SNAPSHOT_EVENT,
  views,
});

describe('a subscribe request for the views channel', () => {
  it.each([
    ['its snapshot', asks('snapshot')],
    ['a cursor', asks('s3')],
    ['the start', asks('start')],
    ['now', asks('now')],
    ['the last entries, up to the bound', asks(`tail:${String(MAX_TAIL)}`)],
    [
      'the tree and the views together',
      {
        subscriptions: [
          { channel: 'tree', from: 'snapshot' },
          { channel: 'views', from: 'snapshot' },
        ],
      },
    ],
  ])('follows %s', (_name, value) => {
    expect(accepts(value)).toBe(true);
  });

  it.each([
    ['a byte offset', asks('b12')],
    ['a tail over the bound', asks(`tail:${String(MAX_TAIL + 1)}`)],
    ['a position that is not one', asks('later')],
    ['approvals, which need the tree', asks('s3', { approvals: true })],
    [
      'the channel twice',
      {
        subscriptions: [
          { channel: 'views', from: 's1' },
          { channel: 'views', from: 's5' },
        ],
      },
    ],
  ])('does not follow it from %s', (_name, value) => {
    expect(accepts(value)).toBe(false);
  });

  it('refuses it exactly as it refuses the usage channel', () => {
    for (const from of ['b12', 'tail:1001', 'later', 'tail:0']) {
      expect(accepts(asks(from))).toBe(accepts({ subscriptions: [{ channel: 'usage', from }] }));
    }
  });
});

describe('a frame of the views channel', () => {
  it.each([
    ['opened', opened],
    ['view_put', rawPut()],
    ['view_patch', rawPatch()],
    ['view_removed', removed],
    ['the snapshot', snapshot()],
    ['an empty snapshot', snapshot([])],
    ['the head', { type: HEAD_EVENT, channel: 'views', cursor: 's7' }],
    ['the end of the replay', { type: REPLAYED_EVENT, channel: 'views', cursor: 's7' }],
    ['the end of the channel', { type: END_EVENT, channel: 'views', reason: 'cut_off' }],
    ['the failed end', { type: END_EVENT, channel: 'views', reason: 'failed', cursor: 's4' }],
  ])('is %s', (_name, value) => {
    expect(isFrame(value)).toBe(true);
  });

  it('names its entry types as known frame types, so a reader parses them and does not skip them', () => {
    for (const type of ['view_put', 'view_patch', 'view_removed']) {
      expect(KNOWN_FRAME_TYPES.has(type)).toBe(true);
      expect(isUnknownFrameType({ type })).toBe(false);
    }
  });

  it.each([
    ['a view_put', rawPut()],
    ['a view_patch', rawPatch()],
    ['a view_removed', removed],
    ['an opened', opened],
  ])('keeps %s through JSON and back to the same data', (_name, value) => {
    const parsed = subscribeFrameSchema.parse(JSON.parse(JSON.stringify(value)));

    expect(JSON.parse(JSON.stringify(parsed))).toEqual(value);
  });

  it('keeps a snapshot through JSON and back to the same data', () => {
    const value = snapshot([record('a'), record('b')]);

    expect(
      JSON.parse(JSON.stringify(subscribeFrameSchema.parse(JSON.parse(JSON.stringify(value))))),
    ).toEqual(value);
  });

  it.each([
    ['a views snapshot that names the tree', { ...snapshot(), channel: 'tree' }],
    ['a views snapshot that names usage', { ...snapshot(), channel: 'usage' }],
    ['a views snapshot that names a node', { ...snapshot(), channel: 'agent-1' }],
    ['a views snapshot at a byte offset', { ...snapshot(), cursor: 'b4' }],
    ['a view_put that names the tree', { ...rawPut(), channel: 'tree' }],
    ['a view_patch that names usage', { ...rawPatch(), channel: 'usage' }],
    ['a view_removed that names a node', { ...removed, channel: 'agent-1' }],
    [
      'a views snapshot with a tree’s body',
      { ...stamp(5), type: SNAPSHOT_EVENT, nodes: [], approvals: [] },
    ],
    [
      'a tree snapshot that names views',
      { ...stamp(5), type: SNAPSHOT_EVENT, channel: 'views', nodes: [], approvals: [] },
    ],
    ['a usage snapshot body that names views', { ...stamp(5), type: SNAPSHOT_EVENT, usage: {} }],
    ['an entry of another type', { ...rawPut(), type: 'view_replaced' }],
    ['a view_put with a field it does not know', { ...rawPut(), extra: true }],
  ])('is not %s', (_name, value) => {
    expect(isFrame(value)).toBe(false);
  });
});

describe('a hostile view in a frame', () => {
  it('is refused where the view bounds are kept: a root nested far past the depth bound, without throwing', () => {
    expect(isFrame(rawPut({ root: nestedStack(20_000) }))).toBe(false);
    expect(isFrame(snapshot([{ ...record('a'), root: nestedStack(20_000) }]))).toBe(false);
    expect(
      isFrame(rawPatch({ ops: [{ op: 'append', id: 'a', items: [nestedStack(20_000)] }] })),
    ).toBe(false);
  });

  it('is refused when it is over the size of a root or of the data an entry may carry', () => {
    const big = { type: 'code', text: 'x'.repeat(48_000) };

    expect(isFrame(rawPut({ root: { type: 'stack', children: [big, big] } }))).toBe(false);
    expect(isFrame(rawPut({ data: 'x'.repeat(16_383) }))).toBe(false);
    expect(
      isFrame(snapshot([{ ...record('a'), root: { type: 'stack', children: [big, big] } }])),
    ).toBe(false);
  });

  it('is refused when a snapshot holds more views than a conversation may, or one view twice', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_unused, index) => ({
        ...record(`v${String(index)}`),
        root: { type: 'divider' },
      }));

    expect(isFrame(snapshot(many(MAX_VIEWS_PER_CONVERSATION)))).toBe(true);
    expect(isFrame(snapshot(many(MAX_VIEWS_PER_CONVERSATION + 1)))).toBe(false);
    expect(isFrame(snapshot([record('a'), record('a')]))).toBe(false);
  });

  it('is refused when its owner, key or surface are not what a view may have', () => {
    expect(isFrame(rawPut({ owner: { by: 'user' } }))).toBe(false);
    expect(isFrame(rawPut({ key: '../../etc' }))).toBe(false);
    expect(isFrame(rawPut({ surface: 'prompt' }))).toBe(false);
  });
});
