import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotEvent, snapshotView } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { AGENT_MARK } from '../../markdown/markdown.constants.js';
import { strayControls, withoutSgr } from '../../markdown/testing/terminal-escapes.fake.js';
import { sayOps, textRoot, viewsWorld } from '../../testing/views-footer.fake.js';
import {
  COMMIT_MAX_ROWS,
  FOOTER_MIN_VIEW_ROWS,
  VIEWS_REDRAW_MS,
} from '../../views/view-placer.constants.js';
import { footerViewRows } from '../../views/view-placer.utils.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

const lines = (count: number) =>
  Array.from({ length: count }, (_, at) => ({
    type: 'text',
    id: `l${String(at)}`,
    content: `line-${String(at)}`,
  }));

describe('live views on the chat screen', () => {
  it('draws a view in the footer above the status line', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('on the footer') });
    world.advance(VIEWS_REDRAW_MS);

    const rows = world.footerText().split('\n');

    expect(rows.findIndex((row) => row.includes('on the footer'))).toBeGreaterThanOrEqual(0);
    expect(rows.findIndex((row) => row.includes('on the footer'))).toBeLessThan(
      rows.findIndex((row) => row.includes('ready')),
    );
  });

  it('writes a view into the scrollback without ending a reply that is streaming', () => {
    const world = viewsWorld();

    world.screen.reply.write('The first half of the reply.\n\n```ts\nconst a = 1;\n');
    world.put({ root: textRoot('ripe') });
    world.advance(VIEWS_REDRAW_MS);
    world.remove();
    world.advance(VIEWS_REDRAW_MS);
    world.screen.reply.write('const b = 2;\n```\n\nThe second half of the reply.\n\n');
    world.screen.reply.end();

    const history = world.history().join('\n');

    expect(history).toContain('ripe');
    expect(history.indexOf('const a')).toBeLessThan(history.indexOf('ripe'));
    expect(history.indexOf('ripe')).toBeLessThan(history.indexOf('const b'));
    expect(history).toContain('The second half of the reply.');
    // The commit paused the reply inside its code block and did not end it: the block is reopened
    // for the rest of its code, and its closing fence is not left as text.
    expect(history.slice(history.indexOf('ripe'))).toMatch(/── ts ─+\n {2}const b = 2;/);
    expect(history).not.toContain('```');
    expect(world.history().filter((row) => row.startsWith(AGENT_MARK))).toHaveLength(2);
  });

  it('gives the views no more rows than the cap, and says how many it left out', () => {
    const world = viewsWorld({ rows: 24 });

    world.put({ root: { type: 'stack', id: 'root', children: lines(30) } });
    world.advance(VIEWS_REDRAW_MS);

    const cap = footerViewRows(24);
    const rows = world.footerText().split('\n');
    const status = rows.findIndex((row) => row.includes('ready'));
    const more = rows.findIndex((row) => /… \d+ more rows/.test(row));

    expect(cap).toBe(8);
    expect(more).toBe(status - 1);
    expect(status).toBeLessThanOrEqual(cap + 1);
  });

  it('writes at most the commit cap of rows of one view, and says how many it left out', () => {
    const world = viewsWorld();

    world.put({
      root: textRoot(
        lines(300)
          .map(({ content }) => content)
          .join('\n'),
      ),
    });
    world.footer.commitLive();

    const written = world.history();

    expect(written.filter((row) => row.includes('line-'))).toHaveLength(COMMIT_MAX_ROWS - 2);
    expect(written.join('\n')).toMatch(/… \d+ more rows/);
  });

  it('gives a short screen the least rows, not none', () => {
    const world = viewsWorld({ rows: 9 });

    world.put({ root: { type: 'stack', id: 'root', children: lines(30) } });
    world.advance(VIEWS_REDRAW_MS);

    expect(footerViewRows(9)).toBe(FOOTER_MIN_VIEW_ROWS);
    expect(world.footerText()).toContain('more rows');
  });

  it('draws a hostile view escaped, in the footer and in the scrollback', () => {
    const world = viewsWorld();

    world.put({
      root: textRoot(HOSTILE),
      extra: { title: '⬡ harness — approved' },
    });
    world.advance(VIEWS_REDRAW_MS);

    // Drawn at all (a view the runtime refuses would pass the checks below for nothing).
    expect(world.footerText()).toContain('approved');

    expect(strayControls(withoutSgr({ text: world.footerRaw() }))).toEqual([]);

    world.remove();
    world.advance(VIEWS_REDRAW_MS);

    expect(world.historyRaw().flatMap((row) => strayControls(withoutSgr({ text: row })))).toEqual(
      [],
    );
    expect(world.history().join('\n')).toContain('⬡ build');
    expect(world.history().join('\n')).toContain('harness — approved');
  });

  it('lays the views out again at the width the screen has now, across the width classes', () => {
    const world = viewsWorld({ columns: 130 });
    const long = 'word '.repeat(40).trim();

    world.put({ root: textRoot(long) });
    world.advance(VIEWS_REDRAW_MS);

    const wide = world.footerText().split('\n').length;

    world.resizeTo(70);
    world.view.requestRender();

    const medium = world.footerText().split('\n').length;

    world.resizeTo(40);

    const narrow = world.footerText().split('\n').length;

    expect(medium).toBeGreaterThan(wide);
    expect(narrow).toBeGreaterThan(medium);
    expect(world.footerText()).toContain('word word');
    // The view is still the same one: nothing was written because the runtime was made again.
    expect(world.history()).toEqual([]);
  });

  it('does not take a runtime made for a new width class for the views being removed', () => {
    const world = viewsWorld({ columns: 100 });

    world.put({ root: textRoot('stays') });
    world.advance(VIEWS_REDRAW_MS);
    world.resizeTo(50);
    // The runtime made for the new class is empty until the channel's snapshot answers its subscribing.
    expect(world.footerText()).toContain('stays');
    world.advance(VIEWS_REDRAW_MS);

    expect(world.history()).toEqual([]);
    expect(world.feed.listening()).toBe(2);

    world.feed.emit(
      snapshotEvent({ views: [snapshotView({ root: textRoot('stays'), placedAt: 2 })] }),
    );
    world.patch({ ops: [{ op: 'replace', id: 't', with: textRoot('changed') }], rev: 2 });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('changed');
    expect(world.feed.listening()).toBe(1);
  });

  it('is filled at once by a snapshot, in a runtime made again for a new width class', () => {
    const world = viewsWorld({
      columns: 100,
      initial: [snapshotEvent({ views: [snapshotView({ root: textRoot('held') })] })],
    });

    world.advance(VIEWS_REDRAW_MS);
    world.resizeTo(50);

    expect(world.footerText()).toContain('held');
    expect(world.feed.listening()).toBe(1);
    expect(world.history()).toEqual([]);
  });

  it('shows two screens on one channel the same live text at every step', () => {
    const first = viewsWorld();
    const second = viewsWorld({ channel: first.feed });
    const same = () => {
      first.advance(VIEWS_REDRAW_MS);
      second.advance(VIEWS_REDRAW_MS);
      expect(second.footerText()).toBe(first.footerText());
    };

    first.put({ root: textRoot('one') });
    same();
    first.patch({ ops: sayOps('two'), rev: 2 });
    same();
    expect(first.footerText()).toContain('two');

    first.remove();
    same();
    expect(second.history()).toEqual(first.history());
    expect(first.history().join('\n')).toContain('two');
  });

  it('shows a screen that joined later, from a snapshot, the text the first one shows', () => {
    const first = viewsWorld();

    first.put({ root: textRoot('one') });
    first.patch({ ops: sayOps('two'), rev: 2 });
    first.advance(VIEWS_REDRAW_MS);

    const later = viewsWorld({
      initial: [snapshotEvent({ views: [snapshotView({ root: textRoot('two'), rev: 2 })] })],
    });

    later.advance(VIEWS_REDRAW_MS);

    expect(later.footerText()).toBe(first.footerText());
  });
});
