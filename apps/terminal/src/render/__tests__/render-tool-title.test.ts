import { MAX_ITEM_DESCRIPTION_CHARS } from '@sheavly/protocol/item/item.constants';
import { describe, expect, it } from 'vitest';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { batchOf, step } from '../../testing/steps.fake.js';
import { runningToolsText } from '../../tui/view.utils.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const { toolStarted, toolDone } = itemFeed;
const SPLIT = 'first\nsecond\r\nthird\rfourth\u2028fifth\u2029sixth';
const FLAT = 'first second third fourth fifth sixth';
const lines = (text: string) => text.split('\n').filter((line) => line !== '');

describe.each([
  ['chat', createChatLook],
  ['log', () => logLook],
])('a tool title with line breaks, in the %s look', (_name, look) => {
  const setup = () => itemRenderer(look());

  it('draws a completed item on one line', () => {
    const { hear, out } = setup();

    hear(toolDone({ n: 1, callId: 'c1', description: SPLIT }));

    expect(out()).toContain(`⏺ ${FLAT}  $ c1\n`);
    // The title, its result, and the output row the chat look draws under it.
    expect(lines(out())).toHaveLength(look() === logLook ? 2 : 3);
  });

  it('draws the event path’s started tool on one line', () => {
    const { renderer, out } = setup();
    const [started, result] = step('c1', SPLIT);

    for (const event of [started, batchOf(started), result]) renderer.event(event);

    expect(out()).toContain(`⏺ ${FLAT}  $ c1\n`);
    expect(lines(out())).toHaveLength(look() === logLook ? 2 : 3);
  });
});

describe('a running tool title with line breaks', () => {
  it('lists an item on one line, and the footer shows it on one line', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    hear(toolStarted({ n: 1, description: SPLIT }));

    expect(renderer.running[0]?.description).toBe(FLAT);
    expect(runningToolsText({ tools: renderer.running, at: 0 })).toBe(`⏺ ${FLAT} 0s`);
  });

  it('lists the event path’s started tool on one line', () => {
    const { renderer } = itemRenderer(createChatLook());
    const [started] = step('c1', SPLIT);

    renderer.event(started);

    expect(renderer.running[0]?.description).toBe(FLAT);
    expect(runningToolsText({ tools: renderer.running, at: 0 })).toBe(`⏺ ${FLAT} 0s`);
  });
});

describe('a normal or long tool title', () => {
  it('is drawn unchanged when it holds no line break', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(toolDone({ n: 1, callId: 'c1', description: 'Run the "tests" (all) · now' }));

    expect(out()).toContain('⏺ Run the "tests" (all) · now  $ c1\n');
  });

  it('is still cut at the description cap', () => {
    const { hear, renderer, out } = itemRenderer(createChatLook());
    const atCap = 'd'.repeat(MAX_ITEM_DESCRIPTION_CHARS);

    // An item's description is capped by its schema; only an event can carry a longer one.
    hear(toolDone({ n: 1, callId: 'c1', description: atCap }));
    for (const event of step('c2', `${atCap}tail`)) renderer.event(event);

    expect(out()).toContain(`⏺ ${atCap}  $ c1\n`);
    expect(out()).toContain(`⏺ ${atCap}…  $ c2\n`);
  });
});
