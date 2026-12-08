import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

const text = (content: string): ViewComponent => ({ type: 'text', content });

/** Containers 20 levels deep, stack in stack in section in list over and over, with `leaf` at the bottom. */
function nested(leaf: ViewComponent): ViewComponent {
  let node = leaf;

  for (let level = 0; level < 20; level += 1) {
    const kind = level % 4;

    if (kind === 0) node = { type: 'stack', gap: 'small', children: [text('sibling'), node] };
    if (kind === 1) node = { type: 'stack', children: [node] };
    if (kind === 2) node = { type: 'section', title: `Level ${level}`, children: [node] };
    if (kind === 3) node = { type: 'list', ordered: true, items: [text('first'), node] };
  }

  return node;
}

describe('stack', () => {
  const children = [text('one'), text('two'), text('three')];

  it.each([
    ['none', ['one', 'two', 'three']],
    ['small', ['one', 'two', 'three']],
    ['normal', ['one', '', 'two', '', 'three']],
    [undefined, ['one', '', 'two', '', 'three']],
  ] as const)('puts the rows of gap %s apart as said', (gap, rows) => {
    const stack: ViewComponent = { type: 'stack', ...(gap && { gap }), children };

    expect(drawTreeRows({ component: stack, columns: 40 })).toEqual([...rows]);
  });

  it('holds a child that takes several rows whole', () => {
    const stack: ViewComponent = {
      type: 'stack',
      gap: 'none',
      children: [text('alpha beta gamma delta epsilon'), text('after')],
    };

    expect(drawTreeRows({ component: stack, columns: 20 })).toEqual([
      'alpha beta gamma',
      'delta epsilon',
      'after',
    ]);
  });
});

describe('section', () => {
  const body = [text('body')];

  it.each([
    [1, '# Title'],
    [2, '## Title'],
    [3, '### Title'],
    [undefined, '## Title'],
  ] as const)('draws level %s as %s, which survives NO_COLOR', (level, heading) => {
    const section: ViewComponent = {
      type: 'section',
      title: 'Title',
      ...(level && { level }),
      children: body,
    };

    expect(drawTreeRows({ component: section, columns: 40, noColor: true })).toEqual([
      heading,
      '  body',
    ]);
  });

  it('marks a collapsible section ▾ and draws it open, closed or not', () => {
    for (const collapsible of ['open', 'closed'] as const) {
      const section: ViewComponent = { type: 'section', title: 'Log', collapsible, children: body };

      expect(drawTreeRows({ component: section, columns: 40 })).toEqual(['▾ ## Log', '  body']);
    }
  });

  it('draws no mark on a section that is not collapsible', () => {
    const section: ViewComponent = { type: 'section', title: 'Log', children: body };

    expect(drawTreeRows({ component: section, columns: 40 })[0]).toBe('## Log');
  });

  it('draws its actions as buttons under the title, before the children', () => {
    const section: ViewComponent = {
      type: 'section',
      title: 'Log',
      actions: [
        {
          type: 'button',
          id: componentIdSchema.parse('go'),
          label: 'Go on',
          action: { name: 'go' },
        },
      ],
      children: body,
    };

    expect(drawTreeRows({ component: section, columns: 40 })).toEqual([
      '## Log',
      '  [ Go on ]',
      '  body',
    ]);
  });

  it('draws the title as one row of escaped text, and the children set in', () => {
    const section: ViewComponent = {
      type: 'section',
      title: 'two\nlines',
      children: [text('child\nrows')],
    };

    expect(drawTreeRows({ component: section, columns: 40 })).toEqual([
      '## two lines',
      '  child',
      '  rows',
    ]);
  });
});

describe('list', () => {
  it('draws bullets, and numbers right-aligned to the widest', () => {
    const items = Array.from({ length: 10 }, (_, at) => text(`item ${at + 1}`));
    const bullets = drawTreeRows({ component: { type: 'list', items }, columns: 40 });
    const numbers = drawTreeRows({
      component: { type: 'list', ordered: true, items },
      columns: 40,
    });

    expect(bullets.slice(0, 2)).toEqual(['• item 1', '• item 2']);
    expect(numbers[0]).toBe(' 1. item 1');
    expect(numbers[9]).toBe('10. item 10');
  });

  it('hangs a long item under the first row of its text, bullets and numbers alike', () => {
    const long = text('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda');
    const bullets = drawTreeRows({
      component: { type: 'list', items: [long, text('b')] },
      columns: 26,
    });
    const numbers = drawTreeRows({
      component: { type: 'list', ordered: true, items: [long, text('b')] },
      columns: 26,
    });

    expect(bullets).toEqual([
      '• alpha beta gamma delta',
      '  epsilon zeta eta theta',
      '  iota kappa lambda',
      '• b',
    ]);
    expect(numbers).toEqual([
      '1. alpha beta gamma delta',
      '   epsilon zeta eta theta',
      '   iota kappa lambda',
      '2. b',
    ]);
  });

  it('draws a component as an item beside its marker', () => {
    const rows = drawTreeRows({
      component: { type: 'list', items: [{ type: 'link', label: 'docs', to: { view: 'a.b' } }] },
      columns: 40,
    });

    expect(rows).toEqual(['• docs <view:a.b>']);
  });

  it('draws 200 items and counts the rest that a hand-built list holds', () => {
    const items = Array.from({ length: 230 }, (_, at) => text(`i${at}`));
    const rows = drawTreeRows({ component: { type: 'list', items }, columns: 40 });

    expect(rows).toHaveLength(201);
    expect(rows.at(-2)).toBe('• i199');
    expect(rows.at(-1)).toBe('… 30 more items');
  });
});

describe('deeply nested trees', () => {
  it.each(WIDTHS)('draw no row wider than %i columns, 20 levels down', (columns) => {
    const rows = drawTreeRows({ component: nested(text(HOSTILE.repeat(3))), columns });

    for (const row of rows) expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
  });

  it('stop indenting after four levels, so the text keeps the width', () => {
    const rows = drawTreeRows({
      component: nested({ type: 'text', content: 'bottom' }),
      columns: 30,
    });
    const deepest = rows.find((row) => row.includes('bottom')) ?? '';

    expect(deepest.length - deepest.trimStart().length).toBeLessThanOrEqual(8 + 8);
    expect(deepest.trimStart()).toBe('bottom');
  });

  it('draws the sections of every level, flat once past the limit', () => {
    const rows = drawTreeRows({ component: nested(text('bottom')), columns: 40 });

    expect(rows.filter((row) => row.includes('## Level'))).toHaveLength(5);
  });

  it('is done in bounded time', () => {
    const started = performance.now();

    drawTreeRows({ component: nested(text('x'.repeat(100_000))), columns: 20 });

    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe.each(WIDTHS)('hostile text in containers at %i columns', (columns) => {
  const hostile: Record<string, ViewComponent> = {
    stack: { type: 'stack', children: [text(HOSTILE), nested(text(HOSTILE))] },
    section: { type: 'section', title: HOSTILE, collapsible: 'open', children: [text(HOSTILE)] },
    list: {
      type: 'list',
      items: [text(HOSTILE), { type: 'list', ordered: true, items: [text(HOSTILE)] }],
    },
    'long title and child': {
      type: 'section',
      title: 'word '.repeat(20_000),
      children: [text('word '.repeat(20_000))],
    },
  };

  it.each([false, true])('is escaped text, never raw, and fits the row (noColor %s)', (noColor) => {
    for (const [name, component] of Object.entries(hostile)) {
      const raw = withoutOwnEscapes(drawTreeRaw({ component, columns, noColor }));

      expect(strayControls(raw), name).toEqual([]);
      expect(raw.includes('\u2028') || /[\uD800-\uDFFF]/u.test(raw), name).toBe(false);

      for (const row of drawTreeRows({ component, columns, noColor })) {
        expect(visibleWidth(row), `${name}: ${row}`).toBeLessThanOrEqual(columns);
      }
    }
  });

  it('names the escapes it was sent', () => {
    const section: ViewComponent = { type: 'section', title: HOSTILE, children: [] };

    expect(drawTreeRows({ component: section, columns: 120 }).join('')).toContain('\\u001b');
  });
});

describe('the tone of a child', () => {
  it('reaches the row as its mark under NO_COLOR, inside every container', () => {
    const warned: ViewComponent = { type: 'text', tone: 'warning', content: 'careful' };
    const section: ViewComponent = { type: 'section', title: 'S', children: [warned] };
    const list: ViewComponent = { type: 'list', items: [warned] };

    expect(drawTreeRows({ component: section, columns: 40, noColor: true })[1]).toBe('  ⚠ careful');
    expect(drawTreeRows({ component: list, columns: 40, noColor: true })[0]).toBe('• ⚠ careful');
  });
});
