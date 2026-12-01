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
  drained,
  mainLiveStarted,
  mainNodeOpened,
  mainUpdated,
  markers,
  treeNotice,
} from '../../testing/attach-world.fake.js';
import {
  agentClosed,
  agentNode,
  endedAs,
  replayedAt,
  stamped,
  treeSnapshot,
} from '../../testing/frames.fake.js';
import type { SentFrames } from '../../testing/testing.types.js';

/** The tree channel's history, then the main agent's, as a host that sends one channel after another does. */
const TREE_THEN_MAIN: SentFrames = [
  TREE_OPENED,
  mainNodeOpened({ n: 1, order: 2 }),
  treeNotice({ n: 2, order: 4 }),
  MAIN_OPENED,
  mainUpdated({ n: 1, order: 1 }),
  mainUpdated({ n: 2, order: 3 }),
  ...markers({ tree: 's2', main: 's2' }),
];

/** The same history with the main agent's channel first: only the interleaving of arrival differs. */
const MAIN_THEN_TREE: SentFrames = [
  MAIN_OPENED,
  mainUpdated({ n: 1, order: 1 }),
  mainUpdated({ n: 2, order: 3 }),
  TREE_OPENED,
  mainNodeOpened({ n: 1, order: 2 }),
  treeNotice({ n: 2, order: 4 }),
  ...markers({ tree: 's2', main: 's2' }),
];

describe('attachChannels, the replay', () => {
  it('merges the replayed entries of the tree and the main agent in the order the stamps say', async () => {
    const { attached } = await attachedTo({
      connections: [MAIN_SNAPSHOT, [...TREE_THEN_MAIN, ...BOTH_ENDED]],
    });

    // No stamp first (by `at`), then the stamps in their order.
    expect(attached.replay.map(briefEntry)).toEqual([
      'tree:s0',
      'main:s0',
      'main:s1',
      'tree:s1',
      'main:s2',
      'tree:s2',
    ]);
    expect(attached.truncated).toBe(false);
    expect(attached.earlierMainAgents).toBe(0);
  });

  it('gives the same order whichever channel arrives first', async () => {
    const one = await attachedTo({
      connections: [MAIN_SNAPSHOT, [...TREE_THEN_MAIN, ...BOTH_ENDED]],
    });
    const other = await attachedTo({
      connections: [MAIN_SNAPSHOT, [...MAIN_THEN_TREE, ...BOTH_ENDED]],
    });

    // Both fixtures arrive out of `order` (tree s1 is stamped 2, between main s1 and main s2), so
    // a replay yielded in arrival order would differ in one of them.
    const sorted = ['tree:s0', 'main:s0', 'main:s1', 'tree:s1', 'main:s2', 'tree:s2'];

    expect(one.attached.replay.map(briefEntry)).toEqual(sorted);
    expect(other.attached.replay.map(briefEntry)).toEqual(sorted);
  });

  it('breaks a tie of stamp and time by the channel name', async () => {
    const tied: SentFrames = [
      stamped({ entry: TREE_OPENED, at: 1 }),
      MAIN_OPENED,
      ...markers({ tree: 's0', main: 's0' }),
      ...BOTH_ENDED,
    ];
    const { attached } = await attachedTo({ connections: [MAIN_SNAPSHOT, tied] });

    expect(attached.replay.map(briefEntry)).toEqual(['main:s0', 'tree:s0']);
  });

  it('gives each entry its channel, cursor, time and stamp, and the tree before and after it', async () => {
    const { attached } = await attachedTo({
      connections: [MAIN_SNAPSHOT, [...TREE_THEN_MAIN, ...BOTH_ENDED]],
    });
    const opened = attached.replay.find(({ entry }) => entry.type === 'node_opened');
    const updated = attached.replay.find(
      ({ entry }) => entry.channel === 'main' && entry.cursor === 's1',
    );

    expect(updated?.entry).toMatchObject({ channel: 'main', cursor: 's1', at: 1, order: 1 });
    expect(opened?.entry).toMatchObject({ channel: 'tree', cursor: 's1', order: 2 });
    expect(opened?.before.nodes).toEqual([]);
    expect(opened?.after.nodes.map(({ id }) => id)).toEqual(['main']);
    expect(updated?.before).toBe(updated?.after);
    expect(attached.tree.nodes.map(({ id }) => id)).toEqual(['main']);
  });

  it('replays the channels of every main agent a reopened conversation had', async () => {
    const lost = { ...agentNode({ id: 'old' }), state: 'lost', endedAt: 2 };
    const reloaded = treeSnapshot({ n: 3, nodes: [lost, MAIN_NODE] });
    const { attached, asked } = await attachedTo({
      connections: [
        [reloaded],
        [
          TREE_OPENED,
          stamped({ entry: MAIN_OPENED, order: 5 }),
          stamped({ entry: agentClosed({ name: 'old', n: 1 }), order: 2 }),
          ...markers({ tree: 's0', main: 's0' }),
          replayedAt({ name: 'old', cursor: 's1' }),
          ...BOTH_ENDED,
          endedAs({ name: 'old', reason: 'completed' }),
        ],
      ],
    });

    expect(asked()[1]?.subscriptions).toEqual([
      { channel: 'tree', from: 'start' },
      { channel: 'old', from: 'start' },
      { channel: 'main', from: 'start' },
    ]);
    expect(attached.replay.map(briefEntry)).toEqual(['tree:s0', 'old:s1', 'main:s0']);
  });

  it('never asks to answer approvals, in any request', async () => {
    const { asked } = await attachedTo({
      connections: [MAIN_SNAPSHOT, [...TREE_THEN_MAIN, ...BOTH_ENDED]],
    });

    expect(asked()).toHaveLength(2);
    expect(asked().filter((request) => 'approvals' in request)).toEqual([]);
  });
});

describe('attachChannels, what follows the replay', () => {
  it('sorts what came after a channel replayed into the replay while another still did, then passes the rest through', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          mainNodeOpened({ n: 1, order: 2 }),
          replayedAt({ name: 'tree', cursor: 's1' }),
          // Told while the main agent's history is still being sent: it is replay too.
          treeNotice({ n: 2, order: 4 }),
          MAIN_OPENED,
          mainUpdated({ n: 1, order: 1 }),
          replayedAt({ name: 'main', cursor: 's1' }),
          mainUpdated({ n: 2, order: 5 }),
          mainLiveStarted(),
          ...BOTH_ENDED,
        ],
      ],
    });

    expect(attached.replay.map(briefEntry)).toEqual([
      'tree:s0',
      'main:s0',
      'main:s1',
      'tree:s1',
      'tree:s2',
    ]);
    expect((await drained(attached.live)).map(briefEvent)).toEqual([
      'entry main:s2',
      'live item_started',
      'end tree',
      'end main',
    ]);
  });

  it('folds the tree through the live entries too', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          ...markers({ tree: 's0', main: 's0' }),
          mainNodeOpened({ n: 1, order: 2 }),
          ...BOTH_ENDED,
        ],
      ],
    });
    const events = await drained(attached.live);
    const afters = events.flatMap((event) => (event.kind === 'entry' ? [event.after] : []));

    expect(attached.tree.nodes).toEqual([]);
    expect(afters.map(({ nodes }) => nodes.map(({ id }) => id))).toEqual([[MAIN_NODE.id]]);
  });

  it('completes a channel that closed in its replay: its marker, then its end', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          MAIN_OPENED,
          agentClosed({ name: 'main', n: 1 }),
          ...markers({ tree: 's0', main: 's1' }),
          endedAs({ name: 'main', reason: 'completed' }),
          endedAs({ name: 'tree', reason: 'completed' }),
        ],
      ],
    });

    expect(attached.replay.map(briefEntry)).toEqual(['tree:s0', 'main:s0', 'main:s1']);
    expect((await drained(attached.live)).map(briefEvent)).toEqual(['end main', 'end tree']);
  });
});
