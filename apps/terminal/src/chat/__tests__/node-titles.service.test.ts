import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { describe, expect, it } from 'vitest';
import { until } from '../../testing/tree-feed.fake.js';
import { MAX_NODE_TITLES } from '../chat.constants.js';
import { NodeTitles } from '../node-titles.service.js';
import { feedItems } from '../testing/feed-items.fake.js';
import { recordingChat } from '../testing/chat-session.fake.js';
import { replayHistory } from '../testing/replay-history.fake.js';

const node = (id: string) => nodeIdSchema.parse(id);
const items = feedItems();

describe('NodeTitles', () => {
  it('keeps the title of a sub-agent card and of an extension node', () => {
    const titles = new NodeTitles();

    titles.remember(items.card('started', { node: 'worker', title: 'Worker A' }));
    titles.remember({
      type: 'extension_node',
      node: { id: node('build-1'), kind: 'build', title: 'Build', state: 'running', text: 'x' },
    });

    expect(titles.titleOf(node('worker'))).toBe('Worker A');
    expect(titles.titleOf(node('build-1'))).toBe('Build');
  });

  it('knows no title for a node it has not heard, nor from an item that is no card', () => {
    const titles = new NodeTitles();

    titles.remember(items.text('hello'));

    expect(titles.titleOf(node('main'))).toBeUndefined();
    expect(titles.titleOf(node('worker'))).toBeUndefined();
  });

  it('takes the title a later card of the node says', () => {
    const titles = new NodeTitles();

    titles.remember(items.card('started', { node: 'worker', title: 'before' }));
    titles.remember(items.card('status', { node: 'worker', title: 'after' }));

    expect(titles.titleOf(node('worker'))).toBe('after');
  });

  it('forgets the card heard longest ago past its cap, and keeps one heard again', () => {
    const titles = new NodeTitles();

    titles.remember(items.card('started', { node: 'n0', title: 'first' }));

    for (let at = 1; at < MAX_NODE_TITLES; at += 1) {
      titles.remember(items.card('started', { node: `n${String(at)}`, title: `t${String(at)}` }));
    }

    // n0 is heard again, so it is the newest and n1 is the oldest.
    titles.remember(items.card('status', { node: 'n0', title: 'first' }));
    titles.remember(items.card('started', { node: 'extra', title: 'extra' }));

    expect(titles.titleOf(node('n1'))).toBeUndefined();
    expect(titles.titleOf(node('n0'))).toBe('first');
    expect(titles.titleOf(node('extra'))).toBe('extra');
    expect(titles.titleOf(node('n2'))).toBe('t2');
  });
});

describe('a chat with node titles', () => {
  it('keeps the title of every card it hears', () => {
    const titles = new NodeTitles();
    const chat = recordingChat({ nodeTitles: titles });

    chat.session.hear(chat.items.card('started', { node: 'worker', title: 'Worker A' }));

    expect(titles.titleOf(node('worker'))).toBe('Worker A');
  });

  it('keeps the titles of the cards of a resumed conversation, from its replay', async () => {
    const titles = new NodeTitles();
    const chat = recordingChat({ nodeTitles: titles });

    await replayHistory(chat.session);
    await until(() => chat.output().includes('lost the live feed'));

    expect(titles.titleOf(node('worker'))).toBeDefined();
    expect(chat.output()).toContain('sub-agent "worker"');
  });
});
