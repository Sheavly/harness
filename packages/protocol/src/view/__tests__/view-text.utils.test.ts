import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '../component.constants.js';
import { viewTextFixtures } from '../testing/view-text-all-fixtures.fake.js';
import { componentSchema } from '../view-component.validator.js';
import { viewText as viewTextOf } from '../view-text.utils.js';

/** Renders what a view holds: JSON is parsed first, as a runtime parses what it receives. */
const viewText = (value: unknown) => viewTextOf(componentSchema.parse(value));

const fixtures = viewTextFixtures();
const cases = CORE_COMPONENT_TYPES.flatMap((type) =>
  fixtures[type].map((fixture) => ({ type, ...fixture })),
);

describe('viewText', () => {
  it.each(cases)('$type: $name', ({ component, expected }) => {
    expect(viewText(componentSchema.parse(component))).toBe(expected);
  });

  it.each(cases)('$type: $name is a valid component', ({ component }) => {
    expect(componentSchema.safeParse(component).success).toBe(true);
  });

  it('has at least one case for every core component', () => {
    for (const type of CORE_COMPONENT_TYPES) {
      expect(fixtures[type].length).toBeGreaterThan(0);
    }
  });

  it('is deterministic: the same component gives the same text', () => {
    for (const { component } of cases) {
      const parsed = componentSchema.parse(component);

      expect(viewText(parsed)).toBe(viewText(parsed));
    }
  });
});

describe('viewText of a table', () => {
  const table = (cells: Record<string, string>, label = 'Text'): unknown => ({
    type: 'table',
    columns: [{ key: 'text', label }],
    rows: [{ id: 'r1', cells }],
  });

  it('is at most 80 columns wide: the widest column is cut with a mark', () => {
    const lines = viewText(table({ text: 'x'.repeat(100) })).split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Text');
    expect(lines[1]).toBe('-'.repeat(80));
    expect(lines[2]).toBe(`${'x'.repeat(79)}…`);
  });

  it('keeps every line within 80 code points with sixteen wide columns', () => {
    const keys = Array.from({ length: 16 }, (_, index) => `c${index}`);
    const component = {
      type: 'table',
      columns: keys.map((key) => ({ key, label: key.toUpperCase() })),
      rows: [{ id: 'r1', cells: Object.fromEntries(keys.map((key) => [key, 'word '.repeat(10)])) }],
    };

    for (const line of viewText(component).split('\n')) {
      expect(Array.from(line).length).toBeLessThanOrEqual(80);
    }
  });

  it('shows a singular count for one hidden row', () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({ id: `r${index}`, cells: { n: 1 } }));
    const text = viewText({ type: 'table', columns: [{ key: 'n', label: 'N' }], rows });

    expect(text.endsWith('\n(1 more row)')).toBe(true);
  });

  it('writes a boolean, a null and a component cell on one line', () => {
    const text = viewText({
      type: 'table',
      columns: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
        { key: 'c', label: 'C' },
      ],
      rows: [
        {
          id: 'r1',
          cells: {
            a: true,
            b: null,
            c: { type: 'link', to: { url: 'https://a.example' }, label: 'L' },
          },
        },
      ],
    });

    expect(text.split('\n')[2]).toBe('true |   | L <https://a.example>');
  });

  it('collapses whitespace and newlines inside a cell', () => {
    expect(viewText(table({ text: 'a\n  b\tc' })).split('\n')[2]).toBe('a b c');
  });

  it('aligns to the start, the end and the centre', () => {
    const component = {
      type: 'table',
      columns: [
        { key: 'a', label: 'Start', align: 'start' },
        { key: 'b', label: 'End', align: 'end' },
        { key: 'c', label: 'Centre', align: 'center' },
      ],
      rows: [{ id: 'r1', cells: { a: 'x', b: 'y', c: 'z' } }],
    };

    expect(viewText(component).split('\n')[2]).toBe('x     |   y |   z');
  });

  it('counts code points, not UTF-16 units', () => {
    expect(viewText(table({ text: '😀😀' }, 'T')).split('\n')[1]).toBe('--');
  });
});

describe('viewText of the alt rule', () => {
  it('shows an alt instead of the canonical text, for any component but an image', () => {
    expect(
      viewText({ type: 'button', id: 'b', label: 'Go', action: { name: 'go' }, alt: 'Start it' }),
    ).toBe('Start it');
    expect(viewText({ type: 'divider', alt: 'A break' })).toBe('A break');
  });
});

describe('viewText of nesting', () => {
  it('indents a section inside a section, level by level', () => {
    const text = viewText({
      type: 'section',
      title: 'Outer',
      children: [
        {
          type: 'section',
          title: 'Inner',
          level: 3,
          children: [{ type: 'text', content: 'body' }],
        },
      ],
    });

    expect(text).toBe('## Outer\n  ### Inner\n    body');
  });

  it('keeps an empty line of a multi-line text empty and indents the lines after the first', () => {
    const text = viewText({
      type: 'section',
      title: 'S',
      children: [{ type: 'text', content: 'a\n\nb' }],
    });

    expect(text).toBe('## S\n  a\n\n    b');
  });
});
