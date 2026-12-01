import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { NodeUsage } from '@sheavly/protocol/usage/usage.types';
import { endedAs, nodeIdOf, usageEntry, usageSnapshot } from '../../testing/frames.fake.js';
import { served } from '../../testing/subscription-server.fake.js';
import type { ServedSubscription } from '../../testing/testing.types.js';
import { watchNodeUsage } from '../watch-node-usage.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');
const OVER = endedAs({ name: 'usage', reason: 'completed' });
/** The usage after the helper's first call. */
const HELPER_FIRST = usageSnapshot({ n: 1, total: 1, nodes: [{ node: 'helper', calls: 1 }] });

/** Watches `node`'s usage on `world` to the end, and answers the records it was told, in order. */
async function told(params: { world: ServedSubscription; node: string }) {
  const records: (NodeUsage | undefined)[] = [];
  const watch = await watchNodeUsage({
    client: params.world.client,
    id: ID,
    node: nodeIdOf(params.node),
    onChange: (usage) => records.push(usage),
    signal: new AbortController().signal,
  });

  await watch.ended;

  return records.map((record) => record?.calls);
}

describe('watchNodeUsage', () => {
  it('tells the followed node’s record only, and ignores the records of other nodes', async () => {
    const world = served({
      connections: [
        [
          usageSnapshot({ n: 1, total: 2, nodes: [{ node: 'main', calls: 2 }] }),
          usageEntry({ n: 2, node: 'helper', calls: 1, total: 3 }),
          usageEntry({ n: 3, node: 'main', calls: 3, total: 4 }),
          OVER,
        ],
      ],
    });

    expect(await told({ world, node: 'helper' })).toEqual([undefined, 1]);
  });

  it('tells the node’s latest record each time it changes, and nothing for a change of another', async () => {
    const world = served({
      connections: [
        [
          HELPER_FIRST,
          usageEntry({ n: 2, node: 'main', calls: 1, total: 2 }),
          usageEntry({ n: 3, node: 'helper', calls: 2, total: 3 }),
          usageEntry({ n: 4, node: 'helper', calls: 3, total: 4 }),
          OVER,
        ],
      ],
    });

    expect(await told({ world, node: 'helper' })).toEqual([1, 2, 3]);
  });

  it('tells a record before the first call, with no calls, and then the first call’s', async () => {
    const world = served({
      connections: [
        [
          usageSnapshot({ n: 1, total: 0, nodes: [{ node: 'helper', calls: 0 }] }),
          usageEntry({ n: 2, node: 'helper', calls: 1, total: 1 }),
          OVER,
        ],
      ],
    });

    expect(await told({ world, node: 'helper' })).toEqual([0, 1]);
  });

  it('tells it has no record again when the backend no longer keeps it', async () => {
    const world = served({
      connections: [
        [
          HELPER_FIRST,
          usageEntry({ n: 2, node: 'main', calls: 1, total: 2, evicted: ['helper'] }),
          OVER,
        ],
      ],
    });

    expect(await told({ world, node: 'helper' })).toEqual([1, undefined]);
  });
});
