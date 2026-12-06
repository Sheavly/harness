import { describe, expect, it } from 'vitest';
import { MAX_VIEW_COMPONENTS, MAX_VIEW_DEPTH } from '../component.constants.js';
import { componentSchema } from '../view-component.validator.js';
import { resolveCore } from '../view-fallback.utils.js';
import { viewText } from '../view-text.utils.js';
import { validateView, validateWireView } from '../view-validate.utils.js';

const text = (content: string, extra: object = {}) => ({ type: 'text', content, ...extra });
const stack = (children: unknown[]) => ({ type: 'stack', children });
const future = (extra: object = {}) => ({ type: 'future-chart', ...extra });

/** `levels` unknown containers, each holding the next: far deeper than a recursive parse may go. */
function nestedUnknown(levels: number): unknown {
  let node: unknown = text('leaf');

  for (let level = 0; level < levels; level += 1) node = future({ children: [node] });

  return node;
}

describe('validateWireView keeps a component of a type this version does not know', () => {
  it('as a child of a container, a list item or the root, where a component of any type fits', () => {
    expect(validateWireView(stack([text('a'), future()]))).toEqual([]);
    expect(validateWireView({ type: 'list', items: [future()] })).toEqual([]);
    expect(validateWireView(future())).toEqual([]);
    expect(validateWireView(stack([stack([future()])]))).toEqual([]);
  });

  it('while validateView, for an author, still refuses it', () => {
    expect(validateView(stack([text('a'), future()]))).toEqual([
      { path: 'root.children.1', code: 'unknown_component' },
    ]);
  });

  it('but not where only a core component fits: a cell, a kv value, an action, a confirm child', () => {
    const cell = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: future() } }],
    };
    const kv = { type: 'kv', items: [{ label: 'k', value: future() }] };
    const action = { type: 'section', title: 'T', actions: [future()], children: [] };
    const confirm = {
      type: 'confirm',
      id: 'sure',
      title: 'T',
      message: 'M',
      confirmLabel: 'Yes',
      tone: 'warning',
      child: future(),
    };

    expect(validateWireView(cell)).toEqual([
      { path: 'root.rows.r1.cells.a', code: 'unknown_component' },
    ]);
    expect(validateWireView(kv)).toEqual([
      { path: 'root.items.0.value', code: 'unknown_component' },
    ]);
    expect(validateWireView(action)).toEqual([
      { path: 'root.actions.0', code: 'unknown_component' },
    ]);
    expect(validateWireView(confirm)).toEqual([{ path: 'root.child', code: 'unknown_component' }]);
  });

  it.each(['Chart', 'has space', '9chart', '', 'a'.repeat(33), 'a_b', '__proto__'])(
    'and refuses a type that is not a well-formed type name: %j',
    (type) => {
      const issues = validateWireView(stack([{ type }]));

      expect(issues).toContainEqual({ path: 'root.children.0', code: 'invalid_type' });
      expect(issues.every(({ code }) => code === 'invalid_type')).toBe(true);
    },
  );

  it('and refuses a type that is not a string', () => {
    expect(validateWireView(stack([{ type: 5 }])).length).toBeGreaterThan(0);
    expect(validateWireView(stack([{ type: null }])).length).toBeGreaterThan(0);
    expect(validateWireView(stack([{ id: 'x' }])).length).toBeGreaterThan(0);
  });

  it('and still refuses a malformed KNOWN component, at the path of its own field', () => {
    expect(validateWireView(stack([text('a'), stack([{ type: 'text', content: 5 }])]))).toEqual([
      { path: 'root.children.1.children.0.content', code: 'invalid_type' },
    ]);
    expect(validateWireView(stack([{ type: 'text', content: 'a', extra: 1 }]))).toEqual([
      { path: 'root.children.0', code: 'invalid_type' },
    ]);
    expect(validateWireView(stack([{ type: 'stack' }]))).toEqual([
      { path: 'root.children.0.children', code: 'invalid_type' },
    ]);
  });
});

describe('an opaque node carries only what the fallback algorithm reads', () => {
  it('drops every other prop, and never carries arbitrary JSON', () => {
    const parsed = componentSchema.parse(
      future({
        id: 'chart-1',
        alt: 'A chart',
        series: [{ points: [[1, 2]] }],
        payload: { deep: { deeper: ['SECRET'] } },
        children: [{ type: 'future-badge', label: 'inside', extra: 'x' }],
        fallback: text('fb'),
      }),
    );

    expect(parsed).toEqual({
      type: 'future-chart',
      id: 'chart-1',
      alt: 'A chart',
      children: [{ type: 'future-badge' }],
      fallback: { type: 'text', content: 'fb' },
    });
    expect(JSON.stringify(parsed)).not.toContain('SECRET');
  });

  it('is only its type when the writer sent no more', () => {
    expect(componentSchema.parse(future())).toEqual({ type: 'future-chart' });
  });

  it('checks its id, alt, children and fallback', () => {
    for (const bad of [
      { id: 'Bad Id' },
      { alt: 'a'.repeat(1001) },
      { children: 'no' },
      { children: [{ type: 'text' }] },
      { fallback: 'no' },
      { fallback: { type: 'text', content: 5 } },
    ]) {
      expect(validateWireView(stack([future(bad)])).length).toBeGreaterThan(0);
    }
  });

  it('holds at most 100 children, as a stack does', () => {
    const many = (count: number) => Array.from({ length: count }, () => text('a'));

    expect(validateWireView(future({ children: many(100) }))).toEqual([]);
    expect(validateWireView(future({ children: many(101) }))).toEqual([
      { path: 'root.children', code: 'too_big' },
    ]);
  });
});

describe('an opaque node is counted and bounded like any component', () => {
  it('counts its children and fallback, and its own place, against the component cap', () => {
    const children = (count: number) => Array.from({ length: count }, () => text('a'));

    expect(validateWireView(stack([future({ children: children(100) })]))).toEqual([]);
    expect(MAX_VIEW_COMPONENTS).toBe(500);

    const wide = stack(
      Array.from({ length: 5 }, () => future({ children: children(100), fallback: text('f') })),
    );

    expect(validateWireView(wide).map(({ code }) => code)).toContain('too_many_components');
  });

  it('shares one id space with the rest of the view, children and fallback included', () => {
    expect(validateWireView(stack([text('a', { id: 'x' }), future({ id: 'x' })]))).toEqual([
      { path: 'root.children.1', code: 'duplicate_id' },
    ]);
    expect(
      validateWireView(stack([future({ id: 'u', children: [text('a', { id: 'u' })] })])),
    ).toEqual([{ path: 'root.children.0.children.0', code: 'duplicate_id' }]);
    expect(
      validateWireView(
        stack([future({ fallback: text('a', { id: 'f' }) }), text('b', { id: 'f' })]),
      ),
    ).toEqual([{ path: 'root.children.1', code: 'duplicate_id' }]);
  });

  it('counts its depth: a node nested 8 deep is within, 9 is too deep', () => {
    expect(validateWireView(nestedUnknown(MAX_VIEW_DEPTH - 1))).toEqual([]);
    expect(validateWireView(nestedUnknown(MAX_VIEW_DEPTH)).map(({ code }) => code)).toContain(
      'too_deep',
    );
  });

  it('refuses a hostile deep or huge unknown node by code, and never throws', () => {
    for (const levels of [50, 2_000, 20_000]) {
      const issues = validateWireView(nestedUnknown(levels));

      expect(issues.length).toBeGreaterThan(0);
    }

    expect(validateWireView(future({ alt: 'x'.repeat(60_000) }))).toEqual([
      { path: 'root', code: 'too_big' },
    ]);
    expect(validateWireView(future({ extra: Array.from({ length: 60_000 }, () => 1) }))).toEqual([
      { path: 'root', code: 'too_big' },
    ]);
  });

  it('refuses `__proto__` as an own key on an unknown node, before the schema drops it', () => {
    const node = JSON.parse('{"type":"future-chart","__proto__":{"polluted":true}}') as unknown;

    expect(validateWireView(stack([node]))).toEqual([
      { path: 'root.children.0', code: 'invalid_type' },
    ]);
  });
});

describe('what reads a tree that holds an opaque node degrades it, never showing its children', () => {
  const tree = stack([
    text('before'),
    future({ alt: 'A chart of the build', children: [text('HIDDEN')] }),
    future({ fallback: text('the fallback'), children: [text('HIDDEN')] }),
    future({ children: [text('HIDDEN')] }),
    text('after'),
  ]);
  const parsed = componentSchema.parse(tree);

  it('resolveCore: the fallback, else the alt, else a muted marker', () => {
    expect(resolveCore(parsed)).toEqual(
      stack([
        text('before'),
        text('A chart of the build'),
        text('the fallback'),
        { type: 'text', content: '[future-chart not shown]', tone: 'muted' },
        text('after'),
      ]),
    );
  });

  it('viewText: the text of that stand-in, so the two can never disagree', () => {
    expect(viewText(parsed)).toBe(
      'before\nA chart of the build\nthe fallback\n[future-chart not shown]\nafter',
    );
    expect(viewText(parsed)).not.toContain('HIDDEN');
    expect(viewText(parsed)).toBe(viewText(resolveCore(parsed)));
  });

  it('an unknown root and an unknown fallback of an unknown node both degrade', () => {
    const root = componentSchema.parse(
      future({ fallback: future({ alt: 'inner alt', children: [text('HIDDEN')] }) }),
    );

    expect(viewText(root)).toBe('inner alt');
    expect(resolveCore(root)).toEqual(text('inner alt'));
  });

  it('a container whose only trace is an unknown must-honour wrapper never exposes what it wraps', () => {
    const gate = componentSchema.parse(
      future({
        type: 'future-confirm',
        children: [{ type: 'button', id: 'del', label: 'Delete', action: { name: 'delete' } }],
      }),
    );

    expect(JSON.stringify(resolveCore(gate))).not.toContain('delete');
    expect(viewText(gate)).toBe('[future-confirm not shown]');
  });
});
