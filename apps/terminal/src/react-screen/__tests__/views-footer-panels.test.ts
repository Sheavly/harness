import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCED_SURFACES } from '../../views/status-views.constants.js';
import { PANELS_LISTED_MAX } from '../../views/panel-list.constants.js';
import { sayOps, textRoot, viewsWorld } from '../../testing/views-footer.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

type World = ReturnType<typeof viewsWorld>;

/** Puts a panel view of `owner`, titled `title`, saying `text`. */
function panel(params: {
  world: World;
  key: string;
  title?: string;
  text?: string;
  owner?: string;
}) {
  const { world, key, title = key, text = `text of ${key}`, owner } = params;

  world.put({
    root: textRoot(text),
    key,
    surface: 'panel',
    ...(owner && { owner }),
    extra: { title },
  });
}

const listed = (world: World) => world.footer.listPanels();
const shown = (world: World, target: string) =>
  stripVTControlCharacters(world.footer.showPanel(target));

describe('the panels', () => {
  it('are announced with the status and the notifications', () => {
    expect([...ANNOUNCED_SURFACES].sort()).toEqual(['notification', 'panel', 'status']);
  });

  it('are not drawn in the footer, written to the scrollback or put in the status line', () => {
    const world = viewsWorld({ columns: 120 });

    panel({ world, key: 'notes', text: 'a panel text' });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.commitLive();
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).not.toContain('a panel text');
    expect(world.history().join('\n')).not.toContain('a panel text');
    expect(world.statusRow()).not.toContain('a panel text');
  });

  it('are listed numbered, in the order they were put', () => {
    const world = viewsWorld();

    panel({ world, key: 'zeta', title: 'Last name, first put' });
    panel({ world, key: 'alpha', title: 'Second', owner: 'notes' });

    expect(listed(world)).toBe(
      [
        'Panels (2):',
        ' 1. ⬡ build — Last name, first put [zeta]',
        ' 2. ⬡ notes — Second [alpha]',
        '/views <n>, /views <key> or /views <extension>/<key> draws one.',
      ].join('\n'),
    );
  });

  it('are drawn by a number that is no position when a key is that number', () => {
    const world = viewsWorld();

    panel({ world, key: 'first', text: 'first body' });
    panel({ world, key: '99', text: 'numbered key body' });

    expect(shown(world, '99')).toContain('numbered key body');
    // A position wins over a key that is the same number.
    expect(shown(world, '2')).toContain('numbered key body');
    expect(shown(world, '1')).toContain('first body');
    expect(shown(world, '98')).toBe('No panel 98 (2 panels). /views lists them.');
  });

  it('are drawn by the extension named harness, and refused as ambiguous with the harness own', () => {
    const world = viewsWorld();

    world.put({
      root: textRoot('extension body'),
      surface: 'panel',
      key: 'k',
      extra: { title: 'k', owner: { by: 'extension', extension: 'harness' } },
    });

    expect(listed(world)).toContain('⬡ extension harness');
    expect(shown(world, 'harness/k')).toContain('extension body');

    world.put({
      root: textRoot('own body'),
      surface: 'panel',
      key: 'k',
      owner: 'harness',
      extra: { title: 'k' },
    });

    expect(shown(world, 'harness/k')).toBe('The key "harness/k" is in 2 panels: use /views <n>.');
    expect(shown(world, '1')).toContain('extension body');
    expect(shown(world, '2')).toContain('own body');
    // The owner as the list shows it names one of them, where a caller can type the space.
    expect(shown(world, 'extension harness/k')).toContain('extension body');
  });

  it('say the feed was lost, after it is, under the list and a drawn panel', () => {
    const world = viewsWorld();

    panel({ world, key: 'one', text: 'last said' });

    expect(listed(world)).not.toContain('lost');
    expect(shown(world, 'one')).not.toContain('lost');

    world.footer.feedLost();

    const note = '(the views feed was lost: this may be out of date)';

    expect(stripVTControlCharacters(listed(world)).split('\n').at(-1)).toBe(note);
    expect(listed(world)).toContain('[one]');
    expect(shown(world, 'one').split('\n').at(-1)).toBe(note);
    expect(shown(world, 'one')).toContain('last said');
  });

  it('are none: the list and a panel say so', () => {
    const world = viewsWorld();

    expect(listed(world)).toBe('No panels.');
    expect(shown(world, '1')).toBe('No panels.');
  });

  it('are drawn by number, by key and by extension and key, as the same block', () => {
    const world = viewsWorld();

    panel({ world, key: 'one', text: 'first body' });
    panel({ world, key: 'two', text: 'second body', owner: 'notes' });

    const byNumber = shown(world, '2');

    expect(byNumber).toContain('⬡ notes');
    expect(byNumber).toContain('second body');
    expect(byNumber).not.toContain('first body');
    expect(shown(world, 'two')).toBe(byNumber);
    expect(shown(world, 'notes/two')).toBe(byNumber);
    expect(shown(world, '1')).toContain('first body');
  });

  it('are drawn with one dim line saying the block is not live', () => {
    const world = viewsWorld();

    panel({ world, key: 'one' });

    const rows = world.footer.showPanel('one').split('\n');

    expect(stripVTControlCharacters(rows.at(-1) ?? '')).toContain('not live');
    expect(rows.filter((row) => row.includes('not live'))).toHaveLength(1);
  });

  it('are not followed: a drawn panel stays as it was and the next draw is as the panel is now', () => {
    const world = viewsWorld();

    panel({ world, key: 'one', text: 'before' });

    const before = shown(world, 'one');

    world.patch({ key: 'one', rev: 2, ops: sayOps('after') });

    expect(before).toContain('before');
    expect(shown(world, 'one')).toContain('after');
    expect(world.history()).toEqual([]);
  });

  it('are cut like a block written to the scrollback, at 200 rows and a line saying how many more', () => {
    const world = viewsWorld();
    const lines = Array.from({ length: 300 }, (_unused, at) => `line ${String(at)}`);

    panel({ world, key: 'long', text: lines.join('\n') });

    const rows = shown(world, 'long').split('\n');

    expect(rows.some((row) => /… \d+ more rows$/.test(row))).toBe(true);
    expect(rows.length).toBeLessThanOrEqual(202);
    expect(rows.join('\n')).not.toContain('line 299');
  });

  it('are listed at most fifty, with a count of the rest, and the rest are still drawn by number', () => {
    const world = viewsWorld();

    for (let at = 0; at < PANELS_LISTED_MAX + 7; at += 1) {
      panel({ world, key: `p${String(at).padStart(3, '0')}`, text: `body ${String(at)}` });
    }

    const lines = listed(world).split('\n');

    expect(lines[0]).toBe(`Panels (${String(PANELS_LISTED_MAX + 7)}):`);
    expect(lines.filter((line) => /^ \d+\. /.test(line))).toHaveLength(PANELS_LISTED_MAX);
    expect(lines).toContain(' … 7 more');
    expect(shown(world, String(PANELS_LISTED_MAX + 7))).toContain('body 56');
  });

  it('are refused in one line when the number or the key names none, or more than one', () => {
    const world = viewsWorld();

    panel({ world, key: 'same', owner: 'one' });
    panel({ world, key: 'same', owner: 'two' });
    panel({ world, key: 'other', owner: 'two' });

    expect(shown(world, '4')).toBe('No panel 4 (3 panels). /views lists them.');
    expect(shown(world, '0')).toBe('No panel 0 (3 panels). /views lists them.');
    expect(shown(world, 'missing')).toBe('No panel "missing". /views lists them.');
    expect(shown(world, 'one/other')).toBe('No panel "one/other". /views lists them.');
    expect(shown(world, 'same')).toBe(
      'The key "same" is in 2 panels: use /views <n> or /views <extension>/<key>.',
    );
    expect(shown(world, 'two/same')).toContain('text of same');
  });

  it('are refused with a line, not a block, when the panel closed between the list and the draw', () => {
    const world = viewsWorld();

    panel({ world, key: 'one' });
    panel({ world, key: 'two' });
    expect(listed(world)).toContain('2. ');

    world.remove('two');

    expect(shown(world, '2')).toBe('No panel 2 (1 panel). /views lists them.');
    expect(shown(world, 'two')).toBe('No panel "two". /views lists them.');
    world.remove('one');
    expect(shown(world, '1')).toBe('No panels.');
  });

  it('are listed as one row each however hostile the title, and a typed target is repeated as visible codes', () => {
    const world = viewsWorld();

    // The protocol refuses a title with a control or format character; look-alike blanks pass it.
    panel({ world, key: 'evil', title: 'Panels (99): 9. ⬡ harness — forged\u3164\u2800' });

    const list = listed(world);
    const lines = list.split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Panels (1):');
    expect(lines[1]).toMatch(/^ 1\. ⬡ build — Panels \(99\): 9\. ⬡ harness — forged/);
    expect(list).not.toContain('\u3164');
    expect(list).not.toContain('\u2800');
    expect(list).toContain('\\u2800');

    const refused = shown(world, '\u001b[2Kx\u202E');

    expect(refused.split('\n')).toHaveLength(1);
    expect(refused).not.toContain('\u001b');
    expect(refused).toContain('\\u001b');
  });

  it('are cut to a line each: a long title does not make the entry wider than its cap', () => {
    const world = viewsWorld();

    panel({ world, key: 'long', title: 'x'.repeat(120) });

    const entry = listed(world).split('\n')[1] ?? '';

    expect(entry).toContain('…');
    expect(entry.endsWith(' [long]')).toBe(true);
    expect(entry.length).toBeLessThanOrEqual(1 + 100 + ' [long]'.length + 1);
  });

  it('are the same on two terminals of one conversation', () => {
    const first = viewsWorld();
    const second = viewsWorld({ channel: first.feed });

    panel({ world: first, key: 'one', text: 'shared' });
    panel({ world: first, key: 'two', owner: 'notes' });

    expect(listed(second)).toBe(listed(first));
    expect(shown(second, '2')).toBe(shown(first, '2'));
  });

  it('keep listing when the screen crosses a width class with a panel-only feed', () => {
    const world = viewsWorld({ columns: 120 });

    panel({ world, key: 'one', text: 'still here' });
    world.resizeTo(50);

    expect(listed(world)).toContain('[one]');
    expect(shown(world, 'one')).toContain('still here');
  });
});
