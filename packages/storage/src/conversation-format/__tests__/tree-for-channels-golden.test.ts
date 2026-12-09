import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import { goldenShapeOf } from '../../testing/format-fixture.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('tree-for-channels-golden-');

useFixedClock();

/**
 * The output of the step on the fixture `v1/channels-no-tree`, committed once: the tree the live
 * `ExistingChannelsTree` writes, at the fixed time of the test clock, with each model id numbered
 * by its place. It pins what that builder writes: a change to it, to the tree entry writers it
 * uses or to the node shapes it takes fails here, and the change that does it copies the builder
 * into the step's folder first (see the step's header).
 */
const golden = async () => goldenShapeOf('tree-for-channels');

/** The tree of the fixture, as the chain made it. */
async function treeOfFixture() {
  const world = await openChannelsWorld({ root: temp.path() });

  await world.runner.makeCurrent(world.id);

  const shape = await channelShapeOf({ store: world.store, id: world.id });

  return shape.filter(({ channel }) => channel === 'tree');
}

describe('the golden output of the tree for channels step', () => {
  it('is what the chain makes of the fixture v1/channels-no-tree', async () => {
    expect(await treeOfFixture()).toEqual(await golden());
  });

  it('names a node for each agent of the stream and none for the command, and fails when an entry changes', async () => {
    const expected = await golden();
    const [tree] = expected;

    expect(tree?.entries.map((entry) => z.object({ type: z.string() }).parse(entry).type)).toEqual([
      'opened',
      'node_closed',
      'node_closed',
    ]);

    const drifted = structuredClone(await treeOfFixture());

    drifted[0]?.entries.push({ type: 'an entry the builder began to write' });

    expect(drifted).not.toEqual(expected);
  });
});
