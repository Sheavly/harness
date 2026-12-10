import { describe, expect, it } from 'vitest';
import { textRoot, useFakeViewTimers, viewsWorld } from '../../testing/views-footer.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';

useFakeViewTimers();

describe('the surfaces a footer announces', () => {
  it('place a status view on the transcript when only the panels are announced', () => {
    const world = viewsWorld({ surfaces: ['panel'] });

    world.put({ root: textRoot('building'), surface: 'status', key: 'st' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('building');
    expect(world.statusRow()).not.toContain('building');

    world.remove('st');
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history().filter((row) => row.includes('building'))).toHaveLength(1);
  });

  it('place a notification on the transcript too', () => {
    const world = viewsWorld({ surfaces: ['panel'] });

    world.put({
      root: textRoot('heads up'),
      surface: 'notification',
      key: 'note',
      extra: { title: 'Note' },
    });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('heads up');
  });

  it('keep a status view in the status line by default', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('building'), surface: 'status', key: 'st' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footer.rows({ columns: 80, rows: 24 })).toEqual([]);
    expect(world.statusRow()).toContain('building');
  });
});

describe('the views a footer accepts', () => {
  it('are the only transcript views its placer follows', () => {
    const world = viewsWorld({ accept: (views) => views.filter(({ key }) => key !== 'hidden') });

    world.put({ root: textRoot('shown text'), key: 'shown' });
    world.put({ root: textRoot('hidden text'), key: 'hidden' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('shown text');
    expect(world.footerText()).not.toContain('hidden text');

    world.footer.commitLive();

    expect(world.history().join('\n')).not.toContain('hidden text');
  });

  it('see every view by default', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('hidden text'), key: 'hidden' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('hidden text');
  });
});
