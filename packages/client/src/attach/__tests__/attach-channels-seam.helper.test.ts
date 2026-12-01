import { describe, expect, it } from 'vitest';
import {
  BOTH_ENDED,
  MAIN_NODE,
  MAIN_OPENED,
  MAIN_SNAPSHOT,
  TREE_OPENED,
  attachedTo,
  briefEntry,
  briefEvent,
  doneItemDelta,
  drained,
  mainItemDone,
  mainLiveStarted,
  mainNodeOpened,
  mainUpdated,
  markers,
  openItemDelta,
  treeNotice,
} from '../../testing/attach-world.fake.js';
import {
  agentNode,
  agentUpdated,
  replayedAt,
  serviceNode,
  stamped,
  treeEntry,
  treeSnapshot,
} from '../../testing/frames.fake.js';

describe('attachChannels, the seam between the replay and live', () => {
  it('draws a tree entry told between the two markers at its order, not after the later main entries', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          replayedAt({ name: 'tree', cursor: 's0' }),
          // The tree was read first: this entry is live for it, yet older than the main entries.
          mainNodeOpened({ n: 1, order: 2 }),
          MAIN_OPENED,
          mainUpdated({ n: 1, order: 1 }),
          mainUpdated({ n: 2, order: 3 }),
          mainUpdated({ n: 3, order: 4 }),
          replayedAt({ name: 'main', cursor: 's3' }),
          ...BOTH_ENDED,
        ],
      ],
    });
    const opened = attached.replay.find(({ entry }) => entry.type === 'node_opened');

    expect(attached.replay.map(briefEntry)).toEqual([
      'tree:s0',
      'main:s0',
      'main:s1',
      'tree:s1',
      'main:s2',
      'main:s3',
    ]);
    expect(opened?.before.nodes).toEqual([]);
    expect(opened?.after.nodes.map(({ id }) => id)).toEqual(['main']);
    expect(attached.tree.nodes.map(({ id }) => id)).toEqual(['main']);
  });

  it('gives what arrives after the last marker to live, in arrival order and not sorted', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          MAIN_OPENED,
          TREE_OPENED,
          replayedAt({ name: 'main', cursor: 's0' }),
          replayedAt({ name: 'tree', cursor: 's0' }),
          mainUpdated({ n: 1, order: 9 }),
          treeNotice({ n: 1, order: 4 }),
          ...BOTH_ENDED,
        ],
      ],
    });

    const live = await drained(attached.live);

    expect(attached.replay).toHaveLength(2);
    expect(live.map(briefEvent)).toEqual([
      'entry main:s1',
      'entry tree:s1',
      'end tree',
      'end main',
    ]);
  });

  it('drops the live frames of an item the replay completes and keeps those of an item still open', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          MAIN_OPENED,
          replayedAt({ name: 'tree', cursor: 's0' }),
          // Held before the last marker: the item is complete by the entry, the other is open.
          doneItemDelta(),
          mainLiveStarted(),
          mainItemDone({ n: 1, order: 3 }),
          openItemDelta(),
          replayedAt({ name: 'main', cursor: 's1' }),
          ...BOTH_ENDED,
        ],
      ],
    });
    const live = await drained(attached.live);

    expect(attached.replay.map(briefEntry)).toEqual(['tree:s0', 'main:s0', 'main:s1']);
    expect(live.map(briefEvent)).toEqual([
      'live item_started',
      'live item_delta',
      'end tree',
      'end main',
    ]);
  });
});

describe('attachChannels, the tail fallback over a snapshot', () => {
  it('replays the tree entries the snapshot includes without folding them over it', async () => {
    const closed = serviceNode({ id: 'svc', state: 'cancelled' });
    const { attached } = await attachedTo({
      connections: [
        [treeSnapshot({ n: 3, nodes: [MAIN_NODE, closed] })],
        { refuse: { status: 400, code: 'bad_request' } },
        [
          // The tail starts before the snapshot's cursor (s3): s1 and s2 are history it includes.
          stamped({
            entry: treeEntry({
              n: 1,
              type: 'node_opened',
              fields: { node: serviceNode({ id: 'svc' }) },
            }),
            order: 1,
          }),
          stamped({
            entry: treeEntry({ n: 2, type: 'node_closed', fields: { node: closed } }),
            order: 2,
          }),
          stamped({
            entry: treeEntry({
              n: 4,
              type: 'node_updated',
              fields: { node: agentNode({ id: 'main', state: 'idle' }) },
            }),
            order: 4,
          }),
          agentUpdated({ name: 'main', n: 1 }),
          ...markers({ tree: 's4', main: 's1' }),
          ...BOTH_ENDED,
        ],
      ],
    });
    const stateOf = (tree: { nodes: { id: string; state: string }[] }, id: string) =>
      tree.nodes.find((node) => node.id === id)?.state;

    expect(attached.replay.map(briefEntry)).toEqual(['main:s1', 'tree:s1', 'tree:s2', 'tree:s4']);

    for (const { before, after } of attached.replay) {
      expect(stateOf(before, 'svc')).toBe('cancelled');
      expect(stateOf(after, 'svc')).toBe('cancelled');
    }

    expect(attached.tree.nodes.map(({ id, state }) => `${id}:${state}`)).toEqual([
      'main:idle',
      'svc:cancelled',
    ]);
  });
});
