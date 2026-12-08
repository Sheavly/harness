import { describe, expect, it } from 'vitest';
import { RefusedError } from '../../errors/client.errors.js';
import {
  BOTH_ENDED,
  MAIN_NODE,
  MAIN_OPENED,
  MAIN_SNAPSHOT,
  TREE_OPENED,
  attachedTo,
  attachedVia,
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
  agentNode,
  agentOpened,
  agentUpdated,
  endedAs,
  replayedAt,
  treeEntry,
  treeSnapshot,
} from '../../testing/frames.fake.js';
import { DROP, served } from '../../testing/subscription-server.fake.js';

describe('attachChannels, a connection that drops', () => {
  it('resumes a drop before the markers after the last cursor, and delivers nothing twice', async () => {
    const { attached, asked } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [TREE_OPENED, mainNodeOpened({ n: 1, order: 2 }), DROP],
        [
          // The resumed history may start at the cursor itself: it is not told again.
          mainNodeOpened({ n: 1, order: 2 }),
          replayedAt({ name: 'tree', cursor: 's1' }),
          MAIN_OPENED,
          mainUpdated({ n: 1, order: 1 }),
          replayedAt({ name: 'main', cursor: 's1' }),
          ...BOTH_ENDED,
        ],
      ],
    });

    expect(asked()[2]?.subscriptions).toEqual([
      { channel: 'tree', from: 's1' },
      { channel: 'main', from: 'start' },
    ]);
    expect(attached.replay.map(briefEntry)).toEqual(['tree:s0', 'main:s0', 'main:s1', 'tree:s1']);
    expect((await drained(attached.live)).map(briefEvent)).toEqual(['end tree', 'end main']);
  });

  it('resumes a drop after the markers into the live frames', async () => {
    const { attached, asked } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [TREE_OPENED, MAIN_OPENED, ...markers({ tree: 's0', main: 's0' }), DROP],
        [
          // A resumed connection replays after the cursors, and sends its markers again.
          ...markers({ tree: 's0', main: 's0' }),
          treeNotice({ n: 1, order: 3 }),
          mainLiveStarted(),
          ...BOTH_ENDED,
        ],
      ],
    });

    expect(attached.replay.map(briefEntry)).toEqual(['tree:s0', 'main:s0']);
    expect((await drained(attached.live)).map(briefEvent)).toEqual([
      'entry tree:s1',
      'live item_started',
      'end tree',
      'end main',
    ]);
    // The drop came in the live frames, so the resumed request is made as they are read.
    expect(asked()[2]?.subscriptions).toEqual([
      { channel: 'tree', from: 's0' },
      { channel: 'main', from: 's0' },
    ]);
  });
});

describe('attachChannels, what it refuses', () => {
  it('throws the refusal for a conversation that is not running, and changes nothing', async () => {
    const world = served({ connections: [{ refuse: { status: 404, code: 'not_found' } }] });

    await expect(attachedVia({ world })).rejects.toMatchObject({
      name: 'RefusedError',
      code: 'not_found',
    });
    // Every request the server saw was a subscribe: no route that reopens or closes was called.
    expect(world.asked()).toEqual([{ subscriptions: [{ channel: 'tree', from: 'snapshot' }] }]);
  });

  it('throws the same refusal when the conversation stops running between the two requests', async () => {
    const world = served({
      connections: [MAIN_SNAPSHOT, { refuse: { status: 404, code: 'not_found' } }],
    });

    await expect(attachedVia({ world })).rejects.toBeInstanceOf(RefusedError);
    expect(world.asked()).toHaveLength(2);
  });

  it('throws a cursor out of range as it is, without asking again from a tail', async () => {
    const world = served({
      connections: [MAIN_SNAPSHOT, { refuse: { status: 422, code: 'cursor_out_of_range' } }],
    });

    await expect(attachedVia({ world })).rejects.toMatchObject({ code: 'cursor_out_of_range' });
    expect(world.asked()).toHaveLength(2);
  });

  it('is stopped by an abort signal before it asks, and in its live frames', async () => {
    const stopped = new AbortController();

    stopped.abort();

    await expect(
      attachedTo({ connections: [MAIN_SNAPSHOT], signal: stopped.signal }),
    ).rejects.toBeDefined();

    const live = new AbortController();
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        [
          TREE_OPENED,
          MAIN_OPENED,
          ...markers({ tree: 's0', main: 's0' }),
          treeNotice({ n: 1, order: 3 }),
          treeNotice({ n: 2, order: 4 }),
        ],
      ],
      signal: live.signal,
    });
    const seen: string[] = [];

    for await (const event of attached.live) {
      seen.push(briefEvent(event));
      live.abort();
    }

    expect(seen[0]).toBe('entry tree:s1');
  });
});

/** A request refused as over what one request may read. */
const TOO_LARGE = { refuse: { status: 400, code: 'bad_request' } } as const;

/** What a tail of the tree and the main agent answers: they start at the tree's entry 3 and the agent's entry 2. */
const tailsAnswered = () => [
  treeEntry({ n: 3, type: 'storage_failed', fields: { error: 'disk' } }),
  agentUpdated({ name: 'main', n: 2 }),
  ...markers({ tree: 's3', main: 's2' }),
  ...BOTH_ENDED,
];

describe('attachChannels, a history over what a request may read', () => {
  it('reads the last entries of each channel instead, seeded by the snapshot, and says some are not shown', async () => {
    const world = served({ connections: [MAIN_SNAPSHOT, TOO_LARGE, tailsAnswered()] });
    const attached = await attachedVia({ world });

    expect(world.asked()).toEqual([
      { subscriptions: [{ channel: 'tree', from: 'snapshot' }] },
      {
        subscriptions: [
          { channel: 'tree', from: 'start' },
          { channel: 'main', from: 'start' },
        ],
      },
      {
        subscriptions: [
          { channel: 'tree', from: 'tail:1000' },
          { channel: 'main', from: 'tail:1000' },
        ],
      },
    ]);
    expect(attached.truncated && attached.notShown).toBe(5);
    // What `loadEarlier` reads on from: the first entry each channel gave.
    expect(Object.fromEntries(attached.earlier)).toEqual({ tree: 's3', main: 's2' });
    expect(attached.tree.nodes.map(({ id }) => id)).toEqual([MAIN_NODE.id]);
    expect(attached.replay.map(briefEntry)).toEqual(['main:s2', 'tree:s3']);
  });

  it('asks for a quarter as many entries when the tails are over what a request may read too', async () => {
    const world = served({ connections: [MAIN_SNAPSHOT, TOO_LARGE, TOO_LARGE, tailsAnswered()] });
    const attached = await attachedVia({ world });

    expect(world.asked().map(({ subscriptions }) => subscriptions[0]?.from)).toEqual([
      'snapshot',
      'start',
      'tail:1000',
      'tail:250',
    ]);
    expect(attached.truncated).toBe(true);
  });

  it('throws the refusal of the shortest tail when even one entry is too much', async () => {
    const world = served({
      connections: [MAIN_SNAPSHOT, ...Array.from({ length: 7 }, () => TOO_LARGE)],
    });

    await expect(attachedVia({ world })).rejects.toMatchObject({ code: 'bad_request' });
    expect(world.asked().map(({ subscriptions }) => subscriptions[0]?.from)).toEqual([
      'snapshot',
      'start',
      'tail:1000',
      'tail:250',
      'tail:62',
      'tail:15',
      'tail:3',
      'tail:1',
    ]);
  });

  it('does not say a thing is missing when the tails reach the first entries', async () => {
    const { attached } = await attachedTo({
      connections: [
        MAIN_SNAPSHOT,
        { refuse: { status: 400, code: 'bad_request' } },
        [TREE_OPENED, MAIN_OPENED, ...markers({ tree: 's0', main: 's0' }), ...BOTH_ENDED],
      ],
    });

    expect(attached.truncated).toBe(false);
  });
});

describe('attachChannels, a long lineage', () => {
  it('names the newest 31 main agents, with the tree, and says how many it left out', async () => {
    const ids = Array.from({ length: 33 }, (_unused, index) => `m${String(index)}`);
    const nodes = ids.map((id) => agentNode({ id }));
    const named = ids.slice(2);
    const { attached, asked } = await attachedTo({
      connections: [
        [treeSnapshot({ n: 3, nodes })],
        [
          TREE_OPENED,
          ...named.map((name) => agentOpened(name)),
          replayedAt({ name: 'tree', cursor: 's0' }),
          ...named.map((name) => replayedAt({ name, cursor: 's0' })),
          endedAs({ name: 'tree', reason: 'completed' }),
          ...named.map((name) => endedAs({ name, reason: 'completed' })),
        ],
      ],
    });
    const channels = asked()[1]?.subscriptions.map(({ channel }) => channel);

    expect(channels).toEqual(['tree', ...named]);
    expect(attached.earlierMainAgents).toBe(2);
    expect(attached.replay).toHaveLength(32);
  });
});
