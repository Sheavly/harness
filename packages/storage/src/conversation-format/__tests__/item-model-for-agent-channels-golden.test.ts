import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf, entryKindCounts } from '@sheavly/testing/store/channel-shape.fake';
import { collect } from '../../testing/collect.fake.js';
import { goldenShapeOf } from '../../testing/format-fixture.fake.js';
import { openItemWorld } from '../../testing/item-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('item-model-for-agent-channels-golden-');

useFixedClock();

/**
 * The output of the step on the fixture `v2/event-form-agents`, committed once: every channel after
 * the step, with each id (an item's, a session's) numbered by its place, since the migration mints
 * item ids at random. It pins what the live `AgentChannelMigration` writes: a change to it, to the
 * transform it uses or to the entry shapes it reads fails here, and the change that does it copies
 * the migration into the step's folder first (see the step's header).
 */
const golden = async () => goldenShapeOf('item-model-for-agent-channels');

/** The fixture converted by the chain, as its channels read. */
async function convertedFixture() {
  const world = await openItemWorld({ root: temp.path() });

  await world.runner.makeCurrent(world.id);

  return channelShapeOf({ store: world.store, id: world.id });
}

describe('the two-entry agent channel a3, against an expectation written by hand', () => {
  it('opens in the item form and its tool call that never ended is an interrupted item, whatever the golden says', async () => {
    const world = await openItemWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);

    const entries = await collect(world.store.channel({ id: world.id, channel: 'a3' }).read());

    // Written from the fixture's two lines (an `opened`, and a `tool_call_started` with no result after it), not from the transform.
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      cursor: 's0',
      at: 1675,
      type: 'opened',
      format: 1,
      node: { id: 'a3', kind: 'agent', title: 'Writer', parent: 'a1' },
      spawnedAt: { channel: 'a1' },
    });
    expect(entries[1]).toMatchObject({
      cursor: 's1',
      at: 1700,
      type: 'item',
      item: {
        kind: 'tool_call',
        name: 'read_file',
        description: 'calling read_file',
        callId: 'w1',
        reason: 'interrupted',
      },
    });
  });
});

describe('the golden output of the item model for agent channels step', () => {
  it('is what the chain makes of the fixture v2/event-form-agents', async () => {
    expect(await convertedFixture()).toEqual(await golden());
  });

  it('has the tree and the usage as they were, three agents in the item form and the command with its position moved, and fails when an entry changes', async () => {
    const expected = await golden();

    expect(expected.map(({ channel }) => channel)).toEqual([
      'tree',
      'a1',
      'a2',
      'a3',
      'c4',
      'usage',
    ]);
    expect(entryKindCounts(expected)[1]).toMatchObject({ opened: 1, item: 7, event: 5 });

    const drifted = structuredClone(await convertedFixture());

    drifted[1]?.entries.push({ type: 'an entry the migration began to write' });

    expect(drifted).not.toEqual(expected);
  });
});
