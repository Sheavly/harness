import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { drawTreeRows } from '../testing/draw-tree.fake.js';

const DEPTHS = [0, 1, 2, 4, 6, 20];
// From 7 columns, the documented limit below which a framed row may be wider than the screen.
// Below 20 the indent of deep nesting leaves a view too few cells (see docs/views.md, Height), so
// 7, 10 and 15 are swept for one level of nesting only.
const SHALLOW_DEPTHS = [0, 1];
const WIDTH_DEPTHS: [number, number[]][] = [
  [7, SHALLOW_DEPTHS],
  [10, SHALLOW_DEPTHS],
  [15, SHALLOW_DEPTHS],
  ...[20, 30, 40, 59, 60, 80, 119, 120].map((columns): [number, number[]] => [columns, DEPTHS]),
];
const MERGED = /StatusOwner|OwnerResult|passedalice|aliceok/;

/** A component the schema might refuse (over its limits): the view reads it unparsed. */
const raw = (component: unknown) => component as ViewComponent;

const text = (content: string): ViewComponent => ({ type: 'text', content });

const button = raw({
  type: 'button',
  id: 'b',
  label: 'Delete everything now',
  action: { name: 'go' },
});

const statusTable = (more: object = {}) =>
  raw({
    type: 'table',
    columns: [
      { key: 'status', label: 'Status' },
      { key: 'owner', label: 'Owner' },
      { key: 'result', label: 'Result' },
    ],
    rows: [{ id: 'r1', cells: { status: 'passed', owner: 'alice', result: 'ok' }, ...more }],
  });

const rowActions = {
  actions: [{ type: 'button', id: 'a', label: 'Retry the whole run', action: { name: 'go' } }],
};

const kinds: Record<string, ViewComponent> = {
  table: statusTable(),
  'table with component cells': raw({
    type: 'table',
    columns: [
      { key: 'status', label: 'Status' },
      { key: 'owner', label: 'Owner' },
      { key: 'result', label: 'Result' },
    ],
    rows: [
      {
        id: 'r1',
        cells: {
          status: 'passed',
          owner: { type: 'link', label: 'alice', to: { url: 'https://example.com/alice' } },
          result: { type: 'progress', value: 0.5, label: 'copying files', state: 'running' },
        },
      },
    ],
  }),
  'table with row actions': statusTable(rowActions),
  kv: raw({
    type: 'kv',
    items: [
      { label: 'A label that is quite long', value: 'a value that is long enough to wrap around' },
      { label: 'Progress', value: { type: 'progress', value: 0.4, state: 'running' } },
    ],
  }),
  log: raw({
    type: 'log',
    title: 'Output of the build',
    lines: [{ text: [{ text: 'x'.repeat(90) }] }],
  }),
  code: raw({
    type: 'code',
    language: 'ts',
    title: 'A title',
    text: `const a = '${'y'.repeat(90)}';\nlet b;`,
  }),
  progress: raw({ type: 'progress', value: 0.5, label: 'Compiling the project', state: 'running' }),
  divider: raw({ type: 'divider' }),
  text: text('word '.repeat(40)),
  list: raw({ type: 'list', ordered: true, items: [text('one two three four five six seven')] }),
  form: raw({
    type: 'form',
    id: 'f',
    fields: [{ kind: 'text', name: 'a', label: 'Name', placeholder: 'my-application-name' }],
    submit: { label: 'Save the form', action: { name: 's' } },
  }),
  choice: raw({
    type: 'choice',
    id: 'c',
    options: [{ value: 'a', label: 'A fairly long option label here' }],
    action: { name: 'x' },
  }),
  confirm: raw({
    type: 'confirm',
    id: 'k',
    title: 'Delete the whole project?',
    message: 'This is gone for good, and there is no way back from it.',
    confirmLabel: 'Delete it',
    tone: 'danger',
    child: button,
  }),
};

const wrappers = {
  section: (child: ViewComponent): ViewComponent => ({
    type: 'section',
    title: 'Section',
    children: [child],
  }),
  'ordered list': (child: ViewComponent): ViewComponent => ({
    type: 'list',
    ordered: true,
    items: [child],
  }),
  'unordered list': (child: ViewComponent): ViewComponent => ({ type: 'list', items: [child] }),
};

function nestedIn(params: {
  leaf: ViewComponent;
  wrap: keyof typeof wrappers;
  depth: number;
}): ViewComponent {
  let node = params.leaf;

  for (let level = 0; level < params.depth; level += 1) node = wrappers[params.wrap](node);

  return node;
}

describe.each(WIDTH_DEPTHS)('a view nested in containers at %i columns', (columns, depths) => {
  it.each(Object.entries(kinds))('keeps %s inside the columns at every depth', (name, leaf) => {
    for (const wrap of Object.keys(wrappers) as (keyof typeof wrappers)[]) {
      for (const depth of depths) {
        const rows = drawTreeRows({ component: nestedIn({ leaf, wrap, depth }), columns });

        for (const row of rows) {
          expect(visibleWidth(row), `${name} in ${depth} ${wrap}: ${row}`).toBeLessThanOrEqual(
            columns,
          );
          expect(row, `${name} in ${depth} ${wrap}`).not.toMatch(MERGED);
        }
      }
    }
  });
});

describe('a table nested in sections', () => {
  const wide = raw({
    type: 'table',
    columns: ['One', 'Two', 'Three'].map((label) => ({ key: label, label })),
    rows: [{ id: 'r', cells: { One: 'aaaaaaaa', Two: 'bbbbbbbb', Three: 'cccccccc' } }],
  });

  it('is laid out for what is left after the indent of two sections at 30 columns', () => {
    const flat = drawTreeRows({ component: wide, columns: 30 });
    const nested = drawTreeRows({
      component: nestedIn({ leaf: wide, wrap: 'section', depth: 2 }),
      columns: 30,
    });

    expect(flat).toEqual([
      'One       Two       Three',
      '────────  ────────  ────────',
      'aaaaaaaa  bbbbbbbb  cccccccc',
    ]);
    expect(nested.slice(2)).toEqual([
      '    aaaaaaaa',
      '      Two:   bbbbbbbb',
      '      Three: cccccccc',
    ]);
  });
});
