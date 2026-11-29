import { describe, expect, it } from 'vitest';
import { channelsBehindUnreadable } from '../channel-profile.utils.js';
import type { ChannelProfile } from '../migration.types.js';

const agent = (params: { channel: string; parent?: string }): ChannelProfile => ({
  channel: params.channel,
  role: 'agent',
  parent: params.parent === undefined ? undefined : { channel: params.parent, cursor: 's1' },
});

describe('channelsBehindUnreadable', () => {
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
    const behind = channelsBehindUnreadable({ profiles, unreadable: new Set(['c0']) });

    expect(behind).toHaveLength(length - 1);
    expect(behind).not.toContain('free');
    expect(behind).not.toContain('c0');
    expect(behind).toContain(`c${String(length - 1)}`);
  });

  it('leaves a long chain with no unreadable channel alone', () => {
    const profiles = Array.from({ length: 20_000 }, (_, index) =>
      agent({
        channel: `c${String(index)}`,
        ...(index > 0 && { parent: `c${String(index - 1)}` }),
      }),
    );

    expect(channelsBehindUnreadable({ profiles, unreadable: new Set() })).toEqual([]);
  });

  it('ends on a loop and a self reference, and holds what leads into them', () => {
    const profiles = [
      agent({ channel: 'a', parent: 'b' }),
      agent({ channel: 'b', parent: 'a' }),
      agent({ channel: 'self', parent: 'self' }),
      agent({ channel: 'tail', parent: 'a' }),
      agent({ channel: 'fine', parent: 'missing' }),
    ];

    expect(channelsBehindUnreadable({ profiles, unreadable: new Set() }).toSorted()).toEqual([
      'a',
      'b',
      'self',
      'tail',
    ]);
  });
});
