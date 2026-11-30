import { describe, expect, it } from 'vitest';
import { channelsHeld } from '../channel-profile.utils.js';
import type { ChannelProfile } from '../migration.types.js';

const agent = (params: { channel: string; parent?: string }): ChannelProfile => ({
  channel: params.channel,
  role: 'agent',
  parent: params.parent === undefined ? undefined : { channel: params.parent, cursor: 's1' },
});

/** A chain of `length` agent channels, each the parent of the next: `c0` is the root. */
const chainOf = (length: number) =>
  Array.from({ length }, (_, index) =>
    agent({
      channel: `c${String(index)}`,
      ...(index > 0 && { parent: `c${String(index - 1)}` }),
    }),
  );

describe('channelsHeld', () => {
  it('finds every channel of a chain of 20,000 below an unreadable root, and none above it', async () => {
    const length = 20_000;
    const profiles = [
      agent({ channel: 'free' }),
      agent({ channel: 'c0' }),
      ...Array.from({ length: length - 1 }, (_, index) =>
        agent({ channel: `c${String(index + 1)}`, parent: `c${String(index)}` }),
      ),
    ];
    // The top of the chain is unreadable: everything below it is behind it.
    const held = channelsHeld({ profiles, unreadable: new Set(['c0']) });
    const names = held.map(({ channel }) => channel);

    expect(held).toHaveLength(length - 1);
    expect(held.every(({ reason }) => reason === 'parent_unreadable')).toBe(true);
    expect(names).not.toContain('free');
    expect(names).not.toContain('c0');
    expect(names).toContain(`c${String(length - 1)}`);
  });

  it('leaves a long chain with no unreadable channel alone', () => {
    expect(channelsHeld({ profiles: chainOf(20_000), unreadable: new Set() })).toEqual([]);
  });

  it('ends on a loop and a self reference, and holds what leads into them', () => {
    const profiles = [
      agent({ channel: 'a', parent: 'b' }),
      agent({ channel: 'b', parent: 'a' }),
      agent({ channel: 'self', parent: 'self' }),
      agent({ channel: 'tail', parent: 'a' }),
      agent({ channel: 'fine', parent: 'missing' }),
    ];

    const held = channelsHeld({ profiles, unreadable: new Set() });

    expect(held.map(({ channel }) => channel).toSorted()).toEqual(['a', 'b', 'self', 'tail']);
    expect(held.every(({ reason }) => reason === 'parent_unreadable')).toBe(true);
  });

  it('holds the whole tree of an unreadable channel, by reason, and no other tree', () => {
    const profiles = [
      agent({ channel: 'm' }),
      agent({ channel: 'c1', parent: 'm' }),
      agent({ channel: 'c2', parent: 'm' }),
      agent({ channel: 'g', parent: 'c1' }),
      agent({ channel: 'other' }),
      agent({ channel: 'other-child', parent: 'other' }),
    ];
    const held = channelsHeld({ profiles, unreadable: new Set(['c1']) });

    expect(held.toSorted((a, b) => a.channel.localeCompare(b.channel))).toEqual([
      { channel: 'c2', reason: 'linked_unreadable' },
      { channel: 'g', reason: 'parent_unreadable' },
      { channel: 'm', reason: 'linked_unreadable' },
    ]);
  });

  it('holds a very long chain whose unreadable channel is the bottom one', () => {
    const held = channelsHeld({ profiles: chainOf(20_000), unreadable: new Set(['c19999']) });

    expect(held).toHaveLength(19_999);
    expect(held.every(({ reason }) => reason === 'linked_unreadable')).toBe(true);
  });
});
