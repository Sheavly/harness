import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import {
  barOps,
  barRoot,
  expectHarnessIntact,
  statusLineOf,
  textRoot,
  useFakeViewTimers,
} from '../../testing/views-footer.fake.js';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { classicViewsWorld } from '../testing/classic-views.fake.js';

useFakeViewTimers();

const WIDTHS = [120, 80, 40, 20, 10, 5, 3];

describe('a log bound to a node on the classic screen', () => {
  const boundLog = { type: 'log', title: 'Output', source: { kind: 'node-output', node: 'c1' } };

  it('shows the lines of the node in the footer as they come, and writes the tail once it is over', async () => {
    const fake = fakeSourcePort();
    const world = await classicViewsWorld({ sources: fake.port });

    world.put({ root: boundLog, key: 'out' });
    await world.advance(VIEWS_REDRAW_MS);
    expect(world.text()).toContain('(waiting for output)');

    fake.outputs[0]?.push(new TextEncoder().encode('compiling\nlinking\n'));
    await world.advance(VIEWS_REDRAW_MS);
    expect(world.text()).toContain('linking');

    await world.advance(VIEW_IDLE_MS * 3);
    expect(world.text().match(/Output/g)).toHaveLength(1);

    fake.outputs[0]?.end();
    await world.advance(0);
    await world.advance(VIEW_IDLE_MS + VIEWS_REDRAW_MS);

    expect(world.text().match(/linking/g)).toHaveLength(1);
    expect(fake.outputs).toHaveLength(1);
    expect(fake.outputs[0]?.released()).toBe(true);
  });
});

describe('the live views on the classic screen', () => {
  it('draw a progress view in the footer as it changes and write it once, with how often it changed', async () => {
    const world = await classicViewsWorld();

    world.put({ root: barRoot(0.1), key: 'build' });
    await world.advance(VIEWS_REDRAW_MS);

    expect(world.text()).toContain('Building');
    expect(world.text()).toContain('10%');

    for (const [at, value] of [0.2, 0.4, 0.6, 0.8, 1].entries()) {
      world.patch({ key: 'build', rev: at + 2, ops: barOps(value) });
      await world.advance(VIEWS_REDRAW_MS);
    }

    expect(world.text()).toContain('100%');
    expect(world.text().match(/Building/g)).toHaveLength(1);

    world.remove('build');
    await world.advance(VIEWS_REDRAW_MS);

    const text = world.text();

    expect(text.match(/Building/g)).toHaveLength(1);
    expect(text).toContain('(updated 5 times)');
    expect(text).not.toContain('20%');
  });

  it('write what is live when a run ends, once, and what is left when the screen stops', async () => {
    const world = await classicViewsWorld();

    world.put({ root: textRoot('half done'), key: 'a' });
    await world.advance(VIEWS_REDRAW_MS);
    world.footer?.commitLive();
    world.footer?.commitLive();

    expect(world.text().match(/half done/g)).toHaveLength(1);

    world.put({ root: textRoot('on leaving'), key: 'b' });
    await world.advance(VIEWS_REDRAW_MS);
    world.footer?.close();

    expect(world.text().match(/on leaving/g)).toHaveLength(1);

    world.put({ root: textRoot('too late'), key: 'c' });
    await world.advance(VIEW_IDLE_MS * 2);

    expect(world.text()).not.toContain('too late');
  });

  it('write a view that has been idle, once', async () => {
    const world = await classicViewsWorld();

    world.put({ root: textRoot('still here'), key: 'a' });
    await world.advance(VIEW_IDLE_MS + VIEWS_REDRAW_MS * 2);
    await world.advance(VIEW_IDLE_MS * 3);

    expect(world.text().match(/still here/g)).toHaveLength(1);
  });
});

describe('the classic status line', () => {
  it('shows a status view and the flash of a notification after its own segments', async () => {
    const world = await classicViewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling'), key: 'st', owner: 'build', surface: 'status' });
    world.put({
      root: textRoot('3 warnings'),
      key: 'done',
      owner: 'build',
      surface: 'notification',
      extra: { title: 'Build done' },
    });
    await world.advance(VIEWS_REDRAW_MS);

    expect(statusLineOf(world)).toBe(
      '● ready · Fast · context ? · mode: ask · ⬡ build: Build done — 3 warnings · ⬡ build: compiling',
    );
    // Neither is written: the status line is where they live.
    expect(world.text().match(/compiling/g)).toHaveLength(1);

    world.remove('done', 'build');
    world.remove('st', 'build');
    await world.advance(VIEWS_REDRAW_MS);

    expect(statusLineOf(world)).toBe('● ready · Fast · context ? · mode: ask');
  });

  it('leaves the harness own segments as they are without views, at every width', async () => {
    const world = await classicViewsWorld({ columns: 120 });
    const bare = await classicViewsWorld({ columns: 120, bare: true });

    world.put({ root: textRoot('compiling'), key: 'st', owner: 'build', surface: 'status' });
    world.put({
      root: textRoot('ok'),
      key: 'done',
      owner: 'build',
      surface: 'notification',
      extra: { title: 'Build done' },
    });
    await world.advance(VIEWS_REDRAW_MS);

    for (const columns of [120, 80, 60, 40, 30, 20, 12]) {
      expectHarnessIntact({ world, bare, columns });
    }
  });

  it('is the same, byte for byte, for a conversation with no views', async () => {
    const withViews = await classicViewsWorld();
    const bare = await classicViewsWorld({ bare: true });

    for (const width of WIDTHS) {
      expect(withViews.lines(width)).toEqual(bare.lines(width));
    }

    await withViews.advance(VIEW_IDLE_MS * 2);

    expect(withViews.lines()).toEqual(bare.lines());
  });
});

describe('/views on the classic screen', () => {
  it('lists the panels and draws one as it is now', async () => {
    const world = await classicViewsWorld();

    world.put({
      root: textRoot('queue is empty'),
      key: 'queue',
      owner: 'jobs',
      surface: 'panel',
      extra: { title: 'Queue' },
    });
    await world.advance(VIEWS_REDRAW_MS);

    const list = stripVTControlCharacters(world.footer?.listPanels() ?? '');

    expect(list).toContain('jobs');
    expect(list).toContain('queue');
    expect(stripVTControlCharacters(world.footer?.showPanel('1') ?? '')).toContain(
      'queue is empty',
    );
    // A panel is not a live view: it is never in the footer nor written.
    expect(world.text()).not.toContain('queue is empty');
  });
});

describe('the classic screen with a views feed that fails', () => {
  it('says once that the feed was lost, and draws what stays live no further', async () => {
    const world = await classicViewsWorld();

    world.put({ root: textRoot('compiling'), key: 'st', owner: 'build', surface: 'status' });
    await world.advance(VIEWS_REDRAW_MS);
    world.lose(new Error('the stream broke'));
    await world.advance(VIEWS_REDRAW_MS);

    expect(world.notices).toHaveLength(1);
    expect(world.notices[0]).toContain('lost the views');
    expect(statusLineOf(world)).not.toContain('compiling');
  });

  it('says nothing when the server has no views channel', async () => {
    const world = await classicViewsWorld({ unsupported: true });

    await world.advance(VIEWS_REDRAW_MS);

    expect(world.notices).toEqual([]);
    expect(statusLineOf(world)).toBe('● ready · Fast · context ? · mode: ask');
  });
});

describe('a hostile view on the classic screen', () => {
  it('never puts a raw control character or a row wider than the terminal on screen', async () => {
    const world = await classicViewsWorld();

    for (const [at, text] of HOSTILE_VIEW_TEXTS.entries()) {
      for (const surface of ['transcript', 'status', 'notification'] as const) {
        world.put({
          root: textRoot(text),
          key: `${surface}${String(at)}`,
          owner: `x${text.slice(0, 3)}`,
          surface,
          extra: { title: text.slice(0, 40) },
        });
      }
    }

    await world.advance(VIEWS_REDRAW_MS);

    for (const width of WIDTHS) {
      for (const line of world.lines(width)) {
        expect(visibleWidth(line), `width ${String(width)}`).toBeLessThanOrEqual(width);
      }

      const shown = world.text(width).replace(/\n/g, '');

      expect(strayCharactersOf(shown), `width ${String(width)}`).toEqual([]);
    }

    world.footer?.commitLive();

    for (const width of WIDTHS) {
      for (const line of world.lines(width)) {
        expect(visibleWidth(line), `committed at ${String(width)}`).toBeLessThanOrEqual(width);
      }
    }
  });
});

describe('a views source that draws wider than it was asked', () => {
  it('is cut to the terminal, as pi-tui throws on a row that is wider', async () => {
    const world = await classicViewsWorld({ bare: true });
    const wide = `\u001b[31m${'wide '.repeat(60)}\u001b[0m`;

    world.view.setViews({
      rows: () => [wide, '📦'.repeat(80)],
      status: () => ({ flash: [], status: [] }),
      fit: () => undefined,
    });

    for (const width of WIDTHS) {
      const lines = world.lines(width);

      expect(lines.length).toBeGreaterThan(2);

      for (const line of lines) {
        expect(visibleWidth(line), `width ${String(width)}`).toBeLessThanOrEqual(width);
      }
    }
  });
});

describe('a resize of the classic screen', () => {
  it('fits the footer and the status line to the new width at once, and back', async () => {
    const world = await classicViewsWorld({ columns: 120 });

    world.put({ root: barRoot(0.5), key: 'build' });
    world.put({
      root: textRoot('a rather long notification text'),
      key: 'done',
      owner: 'build',
      surface: 'notification',
      extra: { title: 'Build done' },
    });
    await world.advance(VIEWS_REDRAW_MS);

    const wide = statusLineOf(world);

    expect(wide).toContain('Build done');

    world.resizeTo(24);

    for (const line of world.lines()) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(24);
    }

    expect(statusLineOf(world)).not.toBe(wide);

    world.resizeTo(120);

    expect(statusLineOf(world)).toBe(wide);
  });
});
