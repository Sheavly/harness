import { describe, expect, it } from 'vitest';
import { snapshotEvent, snapshotView } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import {
  sayOps,
  statusLineOf as row,
  textRoot,
  useFakeViewTimers,
  viewsWorld,
} from '../../testing/views-footer.fake.js';

useFakeViewTimers();

/** A screen of 100 columns that joined a channel with a status view already on it. */
const joinedWithStatusView = () =>
  viewsWorld({
    columns: 100,
    initial: [
      snapshotEvent({ views: [snapshotView({ root: textRoot('held'), surface: 'status' })] }),
    ],
  });

describe('status views in the status line', () => {
  it('shows a status view as a segment after the harness own, in the screen', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling 12/40'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toBe('● ready · Fast · context ? · mode: ask · ⬡ build: compiling 12/40');
    expect(world.footerText()).toContain('· ⬡ build: compiling 12/40');
  });

  it('does not write a status view to the scrollback, however long it lives or when it ends', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling'), surface: 'status' });
    world.advance(VIEW_IDLE_MS * 3);

    expect(row(world)).toContain('⬡ build: compiling');

    world.footer.commitLive();
    world.remove();
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history()).toEqual([]);
  });

  it('follows the view as it changes and clears the segment when it is removed', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);
    world.patch({ ops: sayOps('linking'), rev: 2 });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toContain('⬡ build: linking');
    expect(row(world)).not.toContain('compiling');

    world.remove();
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toBe('● ready · Fast · context ? · mode: ask');
  });

  it('draws the updates of a second together: one redraw, on the redraw timer', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('0'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);

    const before = world.redraws();

    for (let at = 1; at <= 20; at += 1) {
      world.patch({ ops: sayOps(String(at)), rev: at + 1 });
      world.advance(4);
    }

    expect(world.redraws()).toBe(before);

    world.advance(VIEWS_REDRAW_MS);

    expect(world.redraws()).toBe(before + 1);
    expect(row(world)).toContain('⬡ build: 20');
  });

  it('orders several owners by where their view was first placed, one segment each', () => {
    const world = viewsWorld({ columns: 200 });

    world.put({ root: textRoot('one'), surface: 'status', owner: 'zeta', key: 'a' });
    world.put({ root: textRoot('two'), surface: 'status', owner: 'alpha', key: 'a' });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toMatch(/⬡ zeta: one · ⬡ alpha: two$/);
  });

  it('draws what is not a status view where it was drawn, a transcript view in the footer', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('in the footer'), key: 'a' });
    world.put({ root: textRoot('in the line'), surface: 'status', key: 'b' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('⬡ build');
    expect(row(world)).not.toContain('in the footer');
    expect(row(world)).toContain('⬡ build: in the line');
  });

  it('does not draw a view of a surface it does not announce, which is placed on the transcript', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('a panel'), surface: 'panel', key: 'p', extra: { title: 'Panel' } });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).not.toContain('a panel');
    expect(world.footerText()).toContain('a panel');
  });

  it('clears the segments when the feed is lost, and leaves the footer', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling'), surface: 'status', key: 'a' });
    world.put({ root: textRoot('live'), key: 'b' });
    world.advance(VIEWS_REDRAW_MS);
    expect(row(world)).toContain('⬡ build: compiling');

    const before = world.redraws();

    world.footer.feedLost();

    expect(world.redraws()).toBe(before + 1);
    expect(row(world)).toBe('● ready · Fast · context ? · mode: ask');
    expect(world.footerText()).toContain('live');
  });

  it('computes the text once for the frames of one state: the screen asks for every frame', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({ root: textRoot('compiling'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);

    const first = world.footer.status({ columns: 120 });

    expect(world.footer.status({ columns: 120 })).toBe(first);
    expect(world.footer.status({ columns: 80 })).not.toBe(first);
  });
});

describe('a screen that crosses a width class with status views', () => {
  it('takes the runtime made for the new class over when its first views are status ones', () => {
    const world = joinedWithStatusView();

    world.advance(VIEWS_REDRAW_MS);
    expect(row(world)).toContain('⬡ build: held');

    world.resizeTo(130);

    // The new runtime was filled as it was subscribed to: with a status view only it must still take over.
    expect(world.feed.listening()).toBe(1);
    expect(row(world)).toContain('⬡ build: held');
  });

  it('does not take over with a status view alone while a transcript view is live: none is written, none twice', () => {
    const status = snapshotView({ root: textRoot('held'), surface: 'status', key: 's' });
    const live = snapshotView({ root: textRoot('still live'), key: 't', placedAt: 11 });
    const initial = [snapshotEvent({ views: [status, live] })];
    const world = viewsWorld({ columns: 100, initial });

    world.advance(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('still live');

    // The runtime made for the new class is filled with the status view first.
    initial.splice(0, initial.length, snapshotEvent({ views: [status] }));
    world.resizeTo(130);
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history()).toEqual([]);
    expect(world.footerText()).toContain('still live');
    expect(row(world)).toContain('⬡ build: held');
    // The old runtime is still the one in use, and observed.
    expect(world.feed.listening()).toBe(2);

    world.feed.emit(snapshotEvent({ views: [status, live], position: 2 }));
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history()).toEqual([]);
    expect(world.footerText()).toContain('still live');
    expect(world.feed.listening()).toBe(1);

    // Removed for real: written once.
    world.remove('t');
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history().join('\n').split('still live')).toHaveLength(2);
  });

  it('keeps following the status views on the runtime that took over', () => {
    const world = joinedWithStatusView();

    world.advance(VIEWS_REDRAW_MS);
    world.resizeTo(130);
    world.patch({ ops: sayOps('changed'), rev: 2 });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toContain('⬡ build: changed');
  });
});
