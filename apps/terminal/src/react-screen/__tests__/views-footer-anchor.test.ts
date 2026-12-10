import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { NodeTitles } from '../../chat/node-titles.service.js';
import { recordingChat } from '../../chat/testing/chat-session.fake.js';
import { replayHistory } from '../../chat/testing/replay-history.fake.js';
import { textRoot, viewsWorld } from '../../testing/views-footer.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const anchoredTo = (node: string) => ({ anchor: { node } });

/** A world whose cards are `titles` (node id to title). */
function worldWith(titles: Record<string, string>, columns?: number) {
  return viewsWorld({
    ...(columns && { columns }),
    anchorTitle: (node) => titles[node],
  });
}

describe('a view anchored to a node', () => {
  it('has a row naming the card above its frame in the footer when the card is known', () => {
    const world = worldWith({ worker: 'sub-agent "worker"' });

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);

    const rows = world.footerText().split('\n');
    const label = rows.findIndex((row) => row.includes('↳ sub-agent "worker"'));

    expect(label).toBeGreaterThanOrEqual(0);
    expect(rows[label + 1]).toContain('⬡');
    expect(world.footerText()).toContain('progress');
  });

  it('has its label made once a frame, whether the view is drawn again or kept', () => {
    const anchorTitle = vi.fn(() => 'sub-agent "worker"');
    const world = viewsWorld({ anchorTitle });

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);
    anchorTitle.mockClear();

    // A width the view was not drawn at: drawn again.
    world.footer.rows({ columns: 90, rows: 24 });
    expect(anchorTitle).toHaveBeenCalledTimes(1);

    // The same frame again: kept.
    world.footer.rows({ columns: 90, rows: 24 });
    expect(anchorTitle).toHaveBeenCalledTimes(2);
  });

  it('is drawn as a plain transcript view when no card of the node is known', () => {
    const anchored = worldWith({});
    const plain = worldWith({});

    anchored.put({ root: textRoot('progress'), extra: anchoredTo('nowhere') });
    plain.put({ root: textRoot('progress') });
    anchored.advance(VIEWS_REDRAW_MS);
    plain.advance(VIEWS_REDRAW_MS);

    expect(anchored.footerText()).not.toContain('↳');
    expect(anchored.footerText()).toBe(plain.footerText());
  });

  it('is drawn with no label when it is anchored to nothing', () => {
    const world = worldWith({ worker: 'sub-agent "worker"' });

    world.put({ root: textRoot('progress') });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).not.toContain('↳');
  });

  it('gets its label when the card is heard after the view, with no change to the view', () => {
    const titles: Record<string, string> = {};
    const world = worldWith(titles);

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).not.toContain('↳');

    titles.worker = 'sub-agent "worker"';
    world.put({ root: textRoot('other'), key: 'second' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('↳ sub-agent "worker"');
  });

  it('shows a hostile card title as one line of visible codes', () => {
    const world = worldWith({ worker: 'evil\u001b[2K\n● ready\u202E' });

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);

    const raw = world.footerRaw();
    const label =
      world
        .footerText()
        .split('\n')
        .find((row) => row.includes('↳')) ?? '';

    expect(raw).not.toContain('\u001b[2K');
    expect(raw).not.toContain('\u202E');
    expect(label).toContain('↳ evil');
    expect(label).toContain('\\u001b');
    expect(label).toContain('● ready');
  });

  it('has its label cut by the width of the screen', () => {
    const world = worldWith({ worker: 'w'.repeat(200) }, 40);

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);

    const label =
      world
        .footerText()
        .split('\n')
        .find((row) => row.includes('↳')) ?? '';

    expect(label.trim().endsWith('…')).toBe(true);
    expect(label.trim().length).toBeLessThanOrEqual(40);
  });

  it('is written to the scrollback with its label when it is removed', () => {
    const world = worldWith({ worker: 'sub-agent "worker"' });

    world.put({ root: textRoot('progress'), extra: anchoredTo('worker') });
    world.advance(VIEWS_REDRAW_MS);
    world.remove();
    world.advance(VIEWS_REDRAW_MS);

    const history = world.history();
    const label = history.findIndex((row) => row.includes('↳ sub-agent "worker"'));

    expect(label).toBeGreaterThanOrEqual(0);
    expect(history[label + 1]).toContain('⬡');
    expect(history.join('\n')).toContain('progress');
  });

  it('is written plain when the card is not known', () => {
    const world = worldWith({});

    world.put({ root: textRoot('progress'), extra: anchoredTo('nowhere') });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.commitLive();

    expect(world.history().join('\n')).toContain('progress');
    expect(world.history().join('\n')).not.toContain('↳');
  });
});

describe('the card of a node and the node a view names', () => {
  it('are the same id at runtime: a card the chat drew from the tree labels the view anchored to that tree node', async () => {
    const titles = new NodeTitles();
    const chat = recordingChat({ nodeTitles: titles });
    const world = viewsWorld({ anchorTitle: (node) => titles.titleOf(node) });

    // The tree of this history opens the node `worker`, and the chat draws its card from that entry.
    await replayHistory(chat.session);

    // The anchor is what the views channel carries, validated into the runtime's view: a string id.
    world.put({ root: textRoot('progress'), extra: { anchor: { node: 'worker' } } });
    world.advance(VIEWS_REDRAW_MS);

    expect(chat.output()).toContain('sub-agent "worker"');
    expect(world.footerText()).toContain(
      `↳ ${titles.titleOf(nodeIdSchema.parse('worker')) ?? '?'}`,
    );
    expect(world.footerText()).not.toContain('↳ ?');
  });
});
