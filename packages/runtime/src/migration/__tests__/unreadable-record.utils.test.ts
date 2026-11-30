import { describe, expect, it } from 'vitest';
import { UNREADABLE_RECORD_REVISION as revision } from '../migration.constants.js';
import {
  currentRecord,
  failureUnchanged,
  knownUnreadable,
  nodeChannelStats,
  recordOf,
  sameRecord,
} from '../unreadable-record.utils.js';

const stat = (channel: string, size = 10, mtimeMs = 1) => ({ channel, size, mtimeMs });

describe('the stats a migration looks at', () => {
  it('leave out the conversation’s own channels', () => {
    expect(nodeChannelStats([stat('main'), stat('tree'), stat('usage')])).toEqual([stat('main')]);
  });
});

describe('which channels are known to be unreadable', () => {
  const record = { revision, channels: [stat('a'), stat('b')] };

  it('holds a channel whose size and time are what the record saw, and no other', () => {
    const stats = [stat('a'), stat('b', 11), stat('c')];

    expect(knownUnreadable({ record, stats })).toEqual(new Set(['a']));
  });

  it('holds none when the time differs, or when there is no record', () => {
    expect(knownUnreadable({ record, stats: [stat('a', 10, 2)] })).toEqual(new Set());
    expect(knownUnreadable({ record: undefined, stats: [stat('a')] })).toEqual(new Set());
  });
});

describe('a failure whose channels did not change', () => {
  const record = {
    revision,
    channels: [],
    failure: { reason: 'quota', sizes: [stat('a'), stat('b')] },
  };

  it('is unchanged when every channel has the stat it had', () => {
    expect(failureUnchanged({ record, stats: [stat('b'), stat('a')] })).toBe(true);
  });

  it.each([
    ['a channel written', [stat('a'), stat('b', 10, 2)]],
    ['a channel added', [stat('a'), stat('b'), stat('c')]],
    ['a channel removed', [stat('a')]],
  ])('is changed by %s', (_name, stats) => {
    expect(failureUnchanged({ record, stats })).toBe(false);
  });

  it('is not one without a failure', () => {
    const held = { revision, channels: [stat('a')] };

    expect(failureUnchanged({ record: held, stats: [stat('a')] })).toBe(false);
    expect(failureUnchanged({ record: undefined, stats: [] })).toBe(false);
  });
});

describe('what is worth writing', () => {
  it('records the unreadable candidates with their stat now, and leaves out one that has none', () => {
    expect(recordOf({ unreadable: ['a', 'gone'], stats: [stat('a'), stat('b')] })).toEqual({
      revision,
      channels: [stat('a')],
    });
  });

  it('is the same when the channels and stats are, in any order, and there is no failure', () => {
    const existing = { revision, channels: [stat('a'), stat('b')] };
    const next = (channels: ReturnType<typeof stat>[]) => ({ revision, channels });

    expect(sameRecord({ existing, next: next([stat('b'), stat('a')]) })).toBe(true);
    expect(sameRecord({ existing, next: next([stat('a'), stat('b', 1)]) })).toBe(false);
    expect(sameRecord({ existing, next: next([stat('a')]) })).toBe(false);
  });

  it('is the same as nothing for an empty record, and a failure is never the same as a record', () => {
    expect(sameRecord({ existing: undefined, next: { revision, channels: [] } })).toBe(true);
    expect(sameRecord({ existing: undefined, next: { revision, channels: [stat('a')] } })).toBe(
      false,
    );
    expect(
      sameRecord({
        existing: { revision, channels: [], failure: { reason: 'quota', sizes: [] } },
        next: { revision, channels: [] },
      }),
    ).toBe(false);
  });

  it('trusts a record of this revision only: any other is as good as none', () => {
    const held = { revision, channels: [stat('a')] };

    expect(currentRecord(held)).toEqual(held);
    expect(currentRecord({ ...held, revision: revision + 1 })).toBeUndefined();
    expect(currentRecord({ ...held, revision: revision - 1 })).toBeUndefined();
    expect(currentRecord(undefined)).toBeUndefined();
  });
});
