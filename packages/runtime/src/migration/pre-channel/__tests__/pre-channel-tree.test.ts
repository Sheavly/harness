import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { emptyTree, applyTreeEntry } from '@sheavly/protocol/tree/tree.utils';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { describe, expect, it } from 'vitest';
import { loopBody } from '../../../testing/loop-events.fake.js';
import {
  childId,
  childInfo,
  endedAs,
  mainId,
  mainInfo,
  OldStream,
  releasedChildStream,
  taskInfo,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { OrderStamper } from '../pre-channel-order.service.js';
import { planPreChannel } from '../pre-channel-plan.helper.js';
import { treeChannelEntries } from '../pre-channel-tree.helper.js';
import type { PreChannelSources } from '../pre-channel.types.js';

/** The tree channel of a stream: every entry, checked against the wire's schema as it is read. */
async function treeOf(sources: PreChannelSources): Promise<ChannelEntry[]> {
  const { plan } = await planPreChannel(sources);
  const entries = treeChannelEntries({
    plan,
    stream: sources.stream,
    stamper: new OrderStamper({ lane: 0, lanes: plan.lanes }),
  });
  const read: ChannelEntry[] = [];

  for await (const entry of entries) read.push(treeChannelEntrySchema.parse(entry));

  return read;
}

const storySources = () => {
  const { entries, history } = story();

  return sourcesOf({ entries, history });
};

describe('the tree channel of a conversation stored before the channel layout', () => {
  it('opens, then lists each node when it began and when it ended, the main agent first', async () => {
    const tree = await treeOf(storySources());

    expect(
      tree.map((entry) => [entry.cursor, entry.type, entry.type.startsWith('node') && entry.node]),
    ).toMatchObject([
      ['s0', 'opened', false],
      ['s1', 'node_opened', { id: 'a1', kind: 'agent', state: 'running' }],
      ['s2', 'node_opened', { id: 'a2', kind: 'agent', parent: 'a1', spawnedBy: 'call_1' }],
      ['s3', 'node_closed', { id: 'a2', state: 'completed' }],
      ['s4', 'node_opened', { id: 'c3', kind: 'command', parent: 'a1', command: 'make' }],
      ['s5', 'node_closed', { id: 'c3', state: 'completed', exitCode: 0 }],
      ['s6', 'prompt_started', false],
      ['s7', 'node_closed', { id: 'a1', state: 'completed' }],
    ]);
  });

  it('names the session of each agent node it opens and closes', async () => {
    const tree = (await treeOf(storySources())).map((entry) => treeChannelEntrySchema.parse(entry));
    const agents = tree.filter(
      (entry) =>
        (entry.type === 'node_opened' || entry.type === 'node_closed') &&
        entry.node.kind === 'agent',
    );

    expect(agents).toMatchObject([
      { node: { id: 'a1', sessionId: mainId() } },
      { node: { id: 'a2', sessionId: childId() } },
      { node: { id: 'a2', sessionId: childId() } },
      { node: { id: 'a1', sessionId: mainId() } },
    ]);
  });

  it('records each session the stream released, after the node closed and at the place it was told', async () => {
    const stream = releasedChildStream().appendEvent({
      session: mainId(),
      body: loopBody.text('after'),
    });
    const tree = await treeOf(sourcesOf({ entries: stream.entries, history: [] }));
    const types = tree.map((entry) => entry.type);

    expect(tree.find((entry) => entry.type === 'session_released')).toMatchObject({
      sessionId: childId(),
      parentSessionId: mainId(),
      startedAt: childInfo().startedAt,
    });
    expect(types.indexOf('session_released')).toBeGreaterThan(types.indexOf('node_closed'));
    expect(types.filter((type) => type === 'session_released')).toHaveLength(1);
  });

  it('records the release of a main session with no parent, and none for a stream that released nothing', async () => {
    const released = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEndAndRelease(mainInfo(endedAs('completed')));
    const tree = await treeOf(sourcesOf({ entries: released.entries, history: [] }));
    const entry = tree.find((each) => each.type === 'session_released');

    expect(entry).toMatchObject({ sessionId: mainId() });
    expect(entry).not.toHaveProperty('parentSessionId');
    expect((await treeOf(storySources())).some((each) => each.type === 'session_released')).toBe(
      false,
    );
  });

  it('is never closed, and folds into the tree a reader draws the lineage from', async () => {
    const tree = await treeOf(storySources());
    const folded = tree.reduce(
      (view, entry) => applyTreeEntry({ tree: view, entry: treeChannelEntrySchema.parse(entry) }),
      emptyTree(),
    );

    expect(tree.at(-1)?.type).not.toBe('closed');
    expect(folded.nodes.map((node) => [node.id, node.parent, node.state])).toEqual([
      ['a1', undefined, 'completed'],
      ['a2', 'a1', 'completed'],
      ['c3', 'a1', 'completed'],
    ]);
  });

  it('carries the prompt a queued line started, where the stream told it', async () => {
    const tree = await treeOf(storySources());

    expect(tree.find((entry) => entry.type === 'prompt_started')).toMatchObject({
      text: 'second prompt',
      queued: [],
    });
  });

  it('closes a node nobody saw end as lost, after every entry of the stream', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendTask({ type: 'task_started', session: mainId(), task: taskInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('still going') });
    const tree = await treeOf(sourcesOf({ entries: stream.entries, history: [] }));

    expect(
      tree.map((entry) => [entry.type, entry.type === 'node_closed' && entry.node]),
    ).toMatchObject([
      ['opened', false],
      ['node_opened', false],
      ['node_opened', false],
      ['node_opened', false],
      ['node_closed', { id: 'a1', state: 'lost' }],
      ['node_closed', { id: 'a2', state: 'lost' }],
      ['node_closed', { id: 'c3', state: 'lost' }],
    ]);
  });

  it('carries a command that was never seen to end with no exit code', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendTask({ type: 'task_started', session: mainId(), task: taskInfo() });
    const tree = await treeOf(sourcesOf({ entries: stream.entries, history: [] }));
    const closed = tree
      .map((entry) => treeChannelEntrySchema.parse(entry))
      .find((entry) => entry.type === 'node_closed' && entry.node.kind === 'command');
    const node = closed?.type === 'node_closed' ? closed.node : undefined;

    expect(node).toMatchObject({ state: 'lost', command: 'make' });
    expect(node).not.toHaveProperty('exitCode');
  });

  it('does not read the stream when it holds no queue entry', async () => {
    const stream = new OldStream().appendUpdate({ type: 'session_started', session: mainInfo() });
    const sources = sourcesOf({ entries: stream.entries, history: [] });
    let reads = 0;
    const counted = {
      ...sources,
      stream: () => {
        reads += 1;

        return sources.stream();
      },
    };

    await treeOf(counted);

    // One read to plan, none to write the tree.
    expect(reads).toBe(1);
  });

  it('stamps every entry with an order that rises, from the stream’s own seq', async () => {
    const tree = await treeOf(storySources());
    const orders = tree.map((entry) => entry.order);

    expect(orders.every((order) => typeof order === 'number')).toBe(true);
    expect(orders).toEqual([...orders].sort((a, b) => Number(a) - Number(b)));
    expect(new Set(orders).size).toBe(orders.length);
  });
});
