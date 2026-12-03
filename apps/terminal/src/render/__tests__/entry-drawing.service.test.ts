import { describe, expect, it } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import {
  agentItem,
  agentNode,
  liveMessageDelta,
  liveMessageStarted,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { childNode } from '../../testing/tree-feed.fake.js';
import { replyItem } from '../../testing/workbook-backend.fake.js';
import { EntryDrawing } from '../entry-drawing.service.js';
import { Renderer } from '../render.service.js';

/** A drawing and what it has written. */
function drawing() {
  let out = '';
  const drawn = new EntryDrawing(new Renderer((text) => void (out += text)));

  return { drawn, out: () => out };
}

const treeNote = (n: number, type: string, fields: object): AttachedSource =>
  treeChannelEntrySchema.parse(treeEntry({ n, type, fields }));

const reply = (params: { channel: string; n: number; text: string }): AttachedSource =>
  channelEntrySchema.parse(
    agentItem({
      name: params.channel,
      n: params.n,
      item: replyItem({ n: params.n, text: params.text }),
    }),
  );

const MAIN_OPENED = treeNote(1, 'node_opened', { node: agentNode({ id: 'a1', state: 'running' }) });

/** A drawing that has been told of the main agent and of its sub-agent `a2`, titled `Helper`. */
function drawingWithHelper() {
  const world = drawing();
  const helper = childNode({ id: 'a2', kind: 'agent', parent: 'a1', title: 'Helper' });

  world.drawn.entry(MAIN_OPENED);
  world.drawn.entry(treeNote(2, 'node_opened', { node: helper }));

  return world;
}

describe('drawing a conversation followed through its channels', () => {
  it('draws the main agent’s items once the tree has told of the main agent', () => {
    const { drawn, out } = drawing();

    drawn.entry(MAIN_OPENED);
    drawn.entry(reply({ channel: 'a1', n: 1, text: 'Hello from the main agent.' }));

    expect(out()).toContain('Hello from the main agent.');
  });

  it('draws the tree’s notices and a sub-agent’s card, with the tree as it stood before and after', () => {
    const { drawn, out } = drawingWithHelper();

    drawn.entry(treeNote(3, 'storage_failed', { error: 'disk full' }));

    expect(out()).toContain('Helper');
    expect(out()).toContain('disk full');
  });

  it('does not draw a sub-agent’s own channel: its card says what it did', () => {
    const { drawn, out } = drawingWithHelper();

    drawn.entry(reply({ channel: 'a2', n: 1, text: 'Words only the helper said.' }));

    expect(out()).not.toContain('Words only the helper said.');
  });

  it('does not draw an agent’s channel before the tree has told of it', () => {
    const { drawn, out } = drawing();

    drawn.entry(reply({ channel: 'a1', n: 1, text: 'Too early.' }));

    expect(out()).toBe('');
  });

  it('draws what an item of the main agent says as it happens, and nothing of another channel', () => {
    const { drawn, out } = drawing();
    const itemId = itemIdOf(7);

    drawn.entry(MAIN_OPENED);
    drawn.live(liveMessageStarted({ name: 'a1', itemId }));
    drawn.live(liveMessageDelta({ name: 'a1', itemId, offset: 0, text: 'Streaming' }));
    drawn.live(liveMessageDelta({ name: 'a2', itemId: itemIdOf(8), offset: 0, text: 'Elsewhere' }));

    expect(out()).toContain('Streaming');
    expect(out()).not.toContain('Elsewhere');
  });
});
