import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@sheavly/client/testing/frames.fake';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { agentCardsOf, chainFrom, parentIndexOf } from '../../transcript/transcript.utils.js';
import { FollowNodeError, FollowUsageError } from '../../errors/follow.errors.js';
import { childNode } from '../../testing/tree-feed.fake.js';
import { parseFollowArgs } from '../follow-args.utils.js';
import { followedAgentOf, followedItemOf } from '../follow-target.utils.js';
import { HELPER, WORLD_CONVERSATION } from '../testing/follow-world.fake.js';

const MAIN = { kind: 'agent', id: 'main', title: 'main', state: 'running', startedAt: 1 };
const node = (id: string) => nodeIdSchema.parse(id);

/** A tree of the main agent, the followed `helper` and the nodes `more` adds. */
const treeOf = (...more: object[]) =>
  treeSnapshotSchema.parse(treeSnapshot({ n: 1, nodes: [MAIN, HELPER, ...more] }));

describe('parseFollowArgs', () => {
  it('reads the conversation id and the session id', () => {
    expect(parseFollowArgs([WORLD_CONVERSATION, 'helper'])).toEqual({
      conversation: WORLD_CONVERSATION,
      node: 'helper',
    });
  });

  it.each([
    [[]],
    [[WORLD_CONVERSATION]],
    [[WORLD_CONVERSATION, 'helper', 'more']],
    [['nope', 'helper']],
    [[WORLD_CONVERSATION, 'Not A Node']],
    [[WORLD_CONVERSATION, '--help']],
  ])('refuses %j with the usage', (argv) => {
    expect(() => parseFollowArgs(argv)).toThrow(FollowUsageError);
    expect(() => parseFollowArgs(argv)).toThrow('Usage: follow <conversation id> <session id>');
  });
});

describe('followedAgentOf', () => {
  it('finds a sub-agent', () => {
    expect(followedAgentOf({ tree: treeOf(), node: node('helper') })).toMatchObject({
      id: 'helper',
      parent: 'main',
    });
  });

  it.each([
    ['ghost', 'there is no node ghost in this conversation'],
    ['main', 'main is the main agent'],
    ['build', 'build is a command, not a sub-agent'],
    ['dev', 'dev is a service, not a sub-agent'],
  ])('refuses %s: %s', (id, message) => {
    const tree = treeOf(
      childNode({ id: 'build', kind: 'command' }),
      childNode({ id: 'dev', kind: 'service' }),
    );

    expect(() => followedAgentOf({ tree, node: node(id) })).toThrow(FollowNodeError);
    expect(() => followedAgentOf({ tree, node: node(id) })).toThrow(message);
  });
});

describe('followedItemOf', () => {
  const nested = childNode({ id: 'nested', kind: 'agent', parent: 'helper', spawnedBy: 'c2' });
  const deeper = childNode({ id: 'deeper', kind: 'agent', parent: 'nested', spawnedBy: 'c3' });
  const sibling = childNode({ id: 'sibling', kind: 'agent', parent: 'main', spawnedBy: 'c9' });
  const cousin = childNode({ id: 'cousin', kind: 'agent', parent: 'sibling', spawnedBy: 'c8' });
  const tree = treeOf(nested, deeper, sibling, cousin);
  /** The cards the tree tells of for `parent`'s sub-agents, as a follower of `helper` takes them. */
  const cardsOf = (parent: string) =>
    agentCardsOf({ tree, parent: node(parent) }).map((item) =>
      followedItemOf({ item, tree, followed: node('helper') }),
    );

  it('keeps the card of a sub-agent below the followed one, as the chat shows the main agent’s: at depth 2', () => {
    const [card] = cardsOf('helper');

    expect(card).toMatchObject({
      type: 'agent',
      change: 'started',
      agent: { id: 'nested', depth: 2, root: 'helper' },
    });
  });

  it('keeps the card of a sub-agent further down at the depth that follows', () => {
    expect(cardsOf('nested')[0]).toMatchObject({ agent: { id: 'deeper', depth: 3 } });
  });

  it('drops the card of a sibling, of one unrelated, and of the followed agent itself', () => {
    expect(cardsOf('main').filter((card) => card !== undefined)).toEqual([]);
    expect(cardsOf('sibling')).toEqual([undefined]);
  });

  it('drops every item that is not a card', () => {
    const { text } = feedItems();

    expect(followedItemOf({ item: text('hi'), tree, followed: node('helper') })).toBeUndefined();
  });

  it('places the cards of a tree of thousands of nodes from one index, with the right depths', () => {
    // Past what a snapshot may hold, so built from a parsed node and not parsed as a whole.
    const small = treeOf(
      childNode({ id: 'tpl', kind: 'agent', parent: 'helper', spawnedBy: 'c1' }),
    );
    const template = small.nodes.find(({ id }) => id === 'tpl');

    if (!template) throw new Error('the template node is in the tree');

    const wide = Array.from({ length: 3000 }, (_unused, index) => ({
      ...template,
      id: node(`w${String(index)}`),
    }));
    const chain = Array.from({ length: 1000 }, (_unused, index) => ({
      ...template,
      id: node(`d${String(index)}`),
      parent: node(index === 0 ? 'helper' : `d${String(index - 1)}`),
    }));
    const big = { ...small, nodes: [...small.nodes, ...wide, ...chain] };
    const parents = parentIndexOf(big);
    const placed = [...agentCardsOf({ tree: big, parent: node('helper') })].map((item) =>
      followedItemOf({ item, tree: big, followed: node('helper'), parents }),
    );
    const [deepCard] = agentCardsOf({ tree: big, parent: node('d998') });
    const deepest = deepCard
      ? followedItemOf({ item: deepCard, tree: big, followed: node('helper'), parents })
      : undefined;

    expect(placed).toHaveLength(3002);
    expect(placed.every((item) => item?.type === 'agent' && item.agent.depth === 2)).toBe(true);
    expect(deepest).toMatchObject({ agent: { id: 'd999', depth: 1001 } });
  });

  it('ends a parent chain in a circle', () => {
    // A snapshot never has a circle: this is what a hostile server's would be.
    const valid = treeOf();
    const loop = {
      ...valid,
      nodes: valid.nodes.map((each) =>
        each.id === 'main' ? { ...each, parent: node('helper') } : each,
      ),
    };

    expect(
      chainFrom({ parent: node('helper'), tree: loop, parents: parentIndexOf(loop) }),
    ).toHaveLength(loop.nodes.length);
  });

  it('takes the card of a sub-agent that ended, with its end', () => {
    const ended = { ...nested, state: 'completed', endedAt: 3, lastOutcome: 'completed' };
    const done = treeOf(ended);
    const cards = agentCardsOf({ tree: done, parent: node('helper') });

    expect(
      cards.map((item) => followedItemOf({ item, tree: done, followed: node('helper') })),
    ).toMatchObject([
      { change: 'started', agent: { id: 'nested', depth: 2 } },
      { change: 'ended', agent: { id: 'nested', depth: 2 } },
    ]);
  });
});
