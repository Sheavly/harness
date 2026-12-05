import { describe, expect, it, vi } from 'vitest';
import { jsonBytes } from '../../extension/extension.utils.js';
import { MAX_VIEW_BYTES } from '../component.constants.js';
import { walkView } from '../view-bounds.utils.js';
import { validateView } from '../view-validate.utils.js';

const text = (content = 'a', extra: object = {}) => ({ type: 'text', content, ...extra });
const stack = (children: unknown[], extra: object = {}) => ({ type: 'stack', children, ...extra });

/** A stack nested `depth` levels deep, the root counted as level 1, with a text at the bottom. */
function nested(depth: number): unknown {
  let node: unknown = text();

  for (let level = 1; level < depth; level += 1) node = stack([node]);

  return node;
}

/** A view of exactly `count` components: a root, five stacks and the rest texts. */
function withComponents(count: number): unknown {
  const texts = Array.from({ length: count - 6 }, () => text());
  const chunks = Array.from({ length: 5 }, (_, index) =>
    stack(texts.filter((_t, i) => i % 5 === index)),
  );

  return stack(chunks);
}

describe('validateView: a valid view', () => {
  it('has no issues', () => {
    expect(validateView(stack([text('hi'), { type: 'divider' }]))).toEqual([]);
  });
});

describe('the depth bound (8)', () => {
  it('holds a view 8 levels deep', () => {
    expect(validateView(nested(8))).toEqual([]);
  });

  it('refuses 9 levels, at the component that is too deep', () => {
    const issues = validateView(nested(9));

    expect(issues).toEqual([{ path: `root${'.children.0'.repeat(8)}`, code: 'too_deep' }]);
  });

  it('counts a table cell as the level below its table', () => {
    const cell = { type: 'link', to: { node: 'a1' } };
    const table = (depth: number) => {
      let node: unknown = {
        type: 'table',
        columns: [{ key: 'c', label: 'C' }],
        rows: [{ id: 'r1', cells: { c: cell } }],
      };

      for (let level = 1; level < depth; level += 1) node = stack([node]);

      return node;
    };

    expect(validateView(table(7))).toEqual([]);
    expect(validateView(table(8))).toEqual([
      { path: `root${'.children.0'.repeat(7)}.rows.r1.cells.c`, code: 'too_deep' },
    ]);
  });

  it('counts a confirm child and a section action as the level below', () => {
    const button = { type: 'button', id: 'b', label: 'x', action: { name: 'x' } };
    const confirm = {
      type: 'confirm',
      id: 'k',
      title: 't',
      message: 'm',
      confirmLabel: 'ok',
      tone: 'warning',
      child: button,
    };
    let node: unknown = confirm;

    for (let level = 1; level < 7; level += 1) node = stack([node]);

    expect(validateView(node)).toEqual([]);
    expect(validateView(stack([node]))).toEqual([
      { path: `root.children.0${'.children.0'.repeat(6)}.child`, code: 'too_deep' },
    ]);
  });

  it('is not defeated by a pathologically deep tree: no stack overflow', () => {
    expect(validateView(nested(1000))).toEqual([
      { path: `root${'.children.0'.repeat(8)}`, code: 'too_deep' },
    ]);
  });
});

describe('the component bound (500)', () => {
  it('holds exactly 500 components', () => {
    expect(validateView(withComponents(500))).toEqual([]);
  });

  it('refuses 501, at the first one past the bound', () => {
    const issues = validateView(withComponents(501));

    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe('too_many_components');
  });

  it('counts table rows: a table and 499 rows are 500, 500 rows are 501', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `r${index}`, cells: {} }));
    const table = (count: number) => ({ type: 'table', columns: [], rows: rows(count) });

    expect(validateView(table(499))).toEqual([]);
    expect(validateView(table(500))).toEqual([
      { path: 'root.rows.r499', code: 'too_many_components' },
    ]);
  });

  it('counts the components of cells and kv values too', () => {
    const cells = Array.from({ length: 250 }, (_, index) => ({
      id: `r${index}`,
      cells: { c: { type: 'text', content: 'x' } },
    }));

    expect(
      validateView({ type: 'table', columns: [{ key: 'c', label: 'C' }], rows: cells }).map(
        ({ code }) => code,
      ),
    ).toEqual(['too_many_components']);
  });
});

describe('the size bound (48 KiB)', () => {
  const full = (pad: number) => {
    const texts = Array.from({ length: 12 }, () => text('a'.repeat(4000)));

    return stack([...texts, text('a'.repeat(pad))]);
  };

  it('holds exactly 49,152 bytes and refuses one more', () => {
    const pad = MAX_VIEW_BYTES - jsonBytes(full(0));

    expect(jsonBytes(full(pad))).toBe(MAX_VIEW_BYTES);
    expect(validateView(full(pad))).toEqual([]);
    expect(validateView(full(pad + 1))).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('counts bytes, not characters', () => {
    const wide = stack(Array.from({ length: 13 }, () => text('é'.repeat(1900))));

    expect(jsonBytes(wide)).toBeGreaterThan(MAX_VIEW_BYTES);
    expect(validateView(wide)).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('refuses a cyclic value without throwing', () => {
    const cycle: Record<string, unknown> = { type: 'stack' };

    cycle.children = [cycle];

    expect(validateView(cycle)).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('refuses a very deep value without throwing, whatever the stack allows', () => {
    // How deep `JSON.stringify` can go differs per Node build: it overflows at 100,000 levels on
    // one and copes with a million on another. Either way the value is too big.
    let node: Record<string, unknown> = { type: 'stack', children: [] };

    for (let level = 0; level < 100_000; level += 1) node = { type: 'stack', children: [node] };

    expect(validateView(node)).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('counts a value whose serialization overflows the stack as infinitely large', () => {
    const stringify = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });

    try {
      expect(jsonBytes({ type: 'stack' })).toBe(Number.POSITIVE_INFINITY);
      expect(validateView({ type: 'stack' })).toEqual([{ path: 'root', code: 'too_big' }]);
    } finally {
      stringify.mockRestore();
    }
  });
});

describe('duplicate ids', () => {
  it('are refused at the second component', () => {
    expect(validateView(stack([text('a', { id: 'x' }), text('b', { id: 'x' })]))).toEqual([
      { path: 'root.children.1', code: 'duplicate_id' },
    ]);
  });

  it('are found across levels and between a component and a table row', () => {
    const table = { type: 'table', columns: [], rows: [{ id: 'dup', cells: {} }] };

    expect(validateView(stack([text('a', { id: 'dup' }), stack([table])]))).toEqual([
      { path: 'root.children.1.children.0.rows.dup', code: 'duplicate_id' },
    ]);
  });

  it('are not raised for components without an id or with distinct ids', () => {
    expect(
      validateView(stack([text('a'), text('b'), text('c', { id: 'x' }), text('d', { id: 'y' })])),
    ).toEqual([]);
  });
});

describe('unknown components', () => {
  it.each(['markdown', 'diff', 'row', 'badge', 'media', 'embed', 'nope'])(
    'refuses %s with its path',
    (type) => {
      expect(validateView(stack([text(), { type }]))).toEqual([
        { path: 'root.children.1', code: 'unknown_component' },
      ]);
    },
  );

  it('refuses an unknown root', () => {
    expect(validateView({ type: 'markdown', source: '# x' })).toEqual([
      { path: 'root', code: 'unknown_component' },
    ]);
  });

  it('does not look inside an unknown component: its children are never counted or walked', () => {
    const issues = validateView(stack([{ type: 'future', children: [nested(30)] }]));

    expect(issues).toEqual([{ path: 'root.children.0', code: 'unknown_component' }]);
  });
});

describe('schema issues', () => {
  it('give the path with component ids for rows, as `root.children.2.rows.r17.cells.status`', () => {
    const rows = Array.from({ length: 17 }, (_, index) => ({
      id: `r${index + 1}`,
      cells: index === 16 ? { status: { type: 'stack', children: [] } } : { status: 'ok' },
    }));
    const table = { type: 'table', columns: [{ key: 'status', label: 'S' }], rows };

    expect(validateView(stack([text(), text(), table]))).toEqual([
      { path: 'root.children.2.rows.r17.cells.status', code: 'invalid_type' },
    ]);
  });

  it('tell a cap from a wrong shape: too_big and invalid_type', () => {
    expect(validateView(text('a'.repeat(4001)))).toEqual([
      { path: 'root.content', code: 'too_big' },
    ]);
    expect(validateView(text(5 as unknown as string))).toEqual([
      { path: 'root.content', code: 'invalid_type' },
    ]);
    expect(validateView({ type: 'text', content: 'a', extra: 1 })).toEqual([
      { path: 'root', code: 'invalid_type' },
    ]);
  });

  it('refuse a javascript: link at its path', () => {
    const view = stack([{ type: 'link', to: { url: 'javascript:alert(1)' } }]);

    expect(validateView(view).map(({ path }) => path)).toEqual(['root.children.0.to.url']);
  });

  it.each([null, undefined, 5, 'text', [], true])(
    'refuse a root that is not an object: %j',
    (root) => {
      expect(validateView(root)).toEqual([{ path: 'root', code: 'invalid_type' }]);
    },
  );

  it('report at most 20 issues, in document order', () => {
    const children = Array.from({ length: 60 }, () => ({ type: 'nope' }));
    const issues = validateView(stack(children));

    expect(issues).toHaveLength(20);
    expect(issues[0]?.path).toBe('root.children.0');
    expect(issues[19]?.path).toBe('root.children.19');
  });

  it('report at most 20 issues when the schema finds them too', () => {
    const children = Array.from({ length: 60 }, () => ({ type: 'text' }));

    expect(validateView(stack(children))).toHaveLength(20);
  });
});

describe('issues never echo a value', () => {
  it('name no input text in a path or code, whatever the input holds', () => {
    const hostile = 'SECRET<script>alert(1)</script>';
    const view = stack([
      { type: hostile },
      {
        type: 'table',
        columns: [{ key: 'a', label: 'A' }],
        rows: [{ id: hostile, cells: { [hostile]: hostile } }],
      },
      text(hostile, { id: hostile, [hostile]: 1 }),
      {
        type: 'table',
        columns: [{ key: 'a', label: 'A' }],
        rows: [{ id: 'ok', cells: { [hostile]: hostile } }],
      },
    ]);

    expect(JSON.stringify(validateView(view))).not.toContain('SECRET');
  });

  it('keeps a cell key out of the path unless it has the shape of a field name', () => {
    const view = {
      type: 'table',
      columns: [],
      rows: [{ id: 'r1', cells: { 'Bad Key': { type: 'x' } } }],
    };

    expect(walkView(view)).toEqual([{ path: 'root.rows.r1.cells._', code: 'unknown_component' }]);
  });
});
