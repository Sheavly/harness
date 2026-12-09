import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { barOps, barRoot, sayOps, textRoot, viewsWorld } from '../../testing/views-footer.fake.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const count = (rows: readonly string[], text: string) =>
  rows.filter((row) => row.includes(text)).length;

describe('the footer of live views', () => {
  it('shows a keyed progress view as it changes and writes it once when it is closed', () => {
    const world = viewsWorld();

    world.put({ root: barRoot(0) });
    world.advance(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('⬡ build');
    expect(world.footerText()).toContain('Building');

    [0.25, 0.5, 0.9].forEach((value, at) => {
      world.patch({ ops: barOps(value), rev: at + 2 });
      world.advance(VIEWS_REDRAW_MS);
    });

    expect(world.footerText()).toContain('90%');
    expect(world.history()).toEqual([]);

    world.remove();

    expect(world.footerText()).not.toContain('Building');
    expect(world.history()).toEqual([]);

    world.advance(VIEWS_REDRAW_MS);

    expect(count(world.history(), 'Building')).toBe(1);
    expect(world.history().join('\n')).toContain('90%');

    world.advance(VIEW_IDLE_MS * 2);

    expect(count(world.history(), 'Building')).toBe(1);
  });

  it('writes a view that did not change for the idle time, once, and clears the footer', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('quiet') });
    world.advance(VIEW_IDLE_MS - 1);
    expect(world.footerText()).toContain('quiet');
    expect(world.history()).toEqual([]);

    world.advance(1);

    expect(world.footerText()).not.toContain('quiet');
    expect(count(world.history(), 'quiet')).toBe(1);

    world.advance(VIEW_IDLE_MS * 3);

    expect(count(world.history(), 'quiet')).toBe(1);
  });

  it('is idle from the last change, not from the first', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('alpha') });
    world.advance(VIEW_IDLE_MS - 1_000);
    world.patch({ ops: sayOps('bravo'), rev: 2 });
    world.advance(VIEW_IDLE_MS - 1_000);

    expect(world.history()).toEqual([]);

    world.advance(1_000);

    expect(count(world.history(), 'bravo')).toBe(1);
  });

  it('writes what is live when the run ends, with how many times it changed', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('one') });
    world.patch({ ops: sayOps('two'), rev: 2 });
    world.patch({ ops: sayOps('three'), rev: 3 });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.commitLive();

    expect(count(world.history(), 'three')).toBe(1);
    expect(world.history().join('\n')).toContain('(updated 2 times)');
    expect(world.footerText()).not.toContain('three');
  });

  it('says nothing about updates for a view that did not change', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('once') });
    world.footer.commitLive();

    expect(world.history().join('\n')).not.toContain('updated');
  });

  it('is live again when a written view changes, and is written again at the new revision', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('first') });
    world.advance(VIEW_IDLE_MS);
    expect(count(world.history(), 'first')).toBe(1);

    world.patch({ ops: sayOps('second'), rev: 2 });
    world.advance(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('second');

    world.footer.commitLive();
    world.footer.commitLive();

    expect(count(world.history(), 'second')).toBe(1);
    expect(count(world.history(), 'first')).toBe(1);
  });

  it('keeps the rows it has given the views while one is live, so it does not jump', () => {
    const world = viewsWorld();
    const lines = ['a', 'b', 'c'].map((id, at) => ({
      type: 'text',
      id,
      content: `row ${id}${String(at)}`,
    }));

    world.put({ root: { type: 'stack', id: 'root', children: lines } });
    world.advance(VIEWS_REDRAW_MS);

    const tall = world.footerText().split('\n').length;

    world.patch({
      ops: [
        { op: 'replace', id: 'root', with: { type: 'stack', id: 'root', children: [lines[0]] } },
      ],
      rev: 2,
    });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).not.toContain('row b');
    expect(world.footerText().split('\n')).toHaveLength(tall);

    world.remove();

    expect(world.footerText().split('\n').length).toBeLessThan(tall);
  });

  it('draws twenty updates in one interval as one redraw', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('start') });
    world.advance(VIEWS_REDRAW_MS);

    const before = world.redraws();

    for (let rev = 2; rev <= 21; rev += 1) {
      world.patch({ ops: sayOps(`step ${String(rev)}`), rev });
    }

    expect(world.redraws()).toBe(before);

    world.advance(VIEWS_REDRAW_MS);

    expect(world.redraws()).toBe(before + 1);
    expect(world.footerText()).toContain('step 21');
  });

  it('writes only the view that was removed and keeps the other live', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('kiwi'), key: 'one' });
    world.put({ root: textRoot('plum'), key: 'two' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('kiwi');
    expect(world.footerText()).toContain('plum');

    world.remove('one');
    world.advance(VIEWS_REDRAW_MS);

    expect(count(world.history(), 'kiwi')).toBe(1);
    expect(world.footerText()).toContain('plum');
    expect(world.footerText()).not.toContain('kiwi');
  });

  it('writes nothing more once closed, and what was live is written first', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('last') });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.close();
    world.footer.close();
    world.put({ root: textRoot('late'), key: 'other' });
    world.advance(VIEW_IDLE_MS * 2);

    expect(count(world.history(), 'last')).toBe(1);
    expect(count(world.history(), 'late')).toBe(0);
    expect(world.feed.listening()).toBe(0);
  });
});
