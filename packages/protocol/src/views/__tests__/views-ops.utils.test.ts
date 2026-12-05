import { describe, expect, it } from 'vitest';
import { walkView } from '../../view/view-bounds.utils.js';
import { componentIdSchema } from '../../view/view.validator.js';
import { viewPatchOpSchema } from '../views.validator.js';
import type { ViewPatchOp } from '../views.types.js';
import { applyPatchOps, locateById } from '../views-ops.utils.js';
import { sampleRoot, texts } from '../testing/views-fixtures.fake.js';

const op = (value: Record<string, unknown>): ViewPatchOp => viewPatchOpSchema.parse(value);

function applied(ops: Record<string, unknown>[], root: unknown = sampleRoot()) {
  return applyPatchOps({ root, ops: ops.map(op) });
}

function changed(ops: Record<string, unknown>[], root: unknown = sampleRoot()): string {
  const result = applied(ops, root);

  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.refusal)}`);

  return JSON.stringify(result.root);
}

function refusal(ops: Record<string, unknown>[], root: unknown = sampleRoot()) {
  const result = applied(ops, root);

  if (result.ok) throw new Error('was applied');

  return result.refusal;
}

describe('replace', () => {
  it('swaps a component for another, wherever it sits, and the root too', () => {
    const next = changed([
      { op: 'replace', id: 'step-1', with: { type: 'text', id: 'step-1', content: 'CHANGED' } },
    ]);

    expect(next).toContain('CHANGED');
    expect(next).not.toContain('"first"');
    expect(changed([{ op: 'replace', id: 'root', with: { type: 'divider' } }])).toBe(
      '{"type":"divider"}',
    );
  });

  it('refuses an id that is not there, a row, and says which operation', () => {
    const missing = { op: 'replace', id: 'gone', with: { type: 'divider' } };
    const row = { op: 'replace', id: 'row-1', with: { type: 'divider' } };

    expect(refusal([missing])).toEqual({ code: 'unknown_id', path: 'ops.0', resync: false });
    expect(refusal([{ op: 'remove', id: 'step-1' }, row])).toEqual({
      code: 'cannot_replace',
      path: 'ops.1',
      resync: false,
    });
  });

  it('refuses an id two components share', () => {
    const root = {
      type: 'stack',
      children: texts({ prefix: 'a', count: 1 }).concat(texts({ prefix: 'a', count: 1 })),
    };

    expect(refusal([{ op: 'replace', id: 'a-0', with: { type: 'divider' } }], root).code).toBe(
      'ambiguous_id',
    );
  });
});

describe('append', () => {
  it.each([
    ['a stack or section', 'details', { type: 'text', id: 'extra', content: 'MARK' }],
    ['a list', 'steps', { type: 'text', id: 'extra', content: 'MARK' }],
    ['a table', 'results', { id: 'row-2', cells: { name: 'MARK' } }],
    ['a log', 'output', { text: [{ text: 'MARK' }] }],
  ])('adds to the end of %s', (_name, id, item) => {
    const next = changed([{ op: 'append', id, items: [item] }]);

    expect(next).toContain('MARK');
    expect(next.indexOf('MARK')).toBeGreaterThan(next.indexOf(`"id":"${id}"`));
  });

  it('keeps what was there and adds in order', () => {
    const next = changed([
      { op: 'append', id: 'steps', items: [{ type: 'text', id: 'b', content: 'b' }] },
      { op: 'append', id: 'steps', items: [{ type: 'text', id: 'c', content: 'c' }] },
    ]);

    expect(next.indexOf('step-1')).toBeLessThan(next.indexOf('"id":"b"'));
    expect(next.indexOf('"id":"b"')).toBeLessThan(next.indexOf('"id":"c"'));
  });

  it.each([
    ['a text', 'title', { type: 'text', id: 'extra', content: 'x' }],
    ['a progress', 'bar', { type: 'text', id: 'extra', content: 'x' }],
    ['table rows to a list', 'steps', { id: 'row-9', cells: { name: 'b' } }],
    ['components to a table', 'results', { type: 'text', id: 'extra', content: 'x' }],
    ['log lines to a stack', 'details', { text: [{ text: 'next' }] }],
    ['components to a log', 'output', { type: 'text', id: 'extra', content: 'x' }],
  ])('refuses to add to %s', (_name, id, item) => {
    expect(refusal([{ op: 'append', id, items: [item] }]).code).toBe('cannot_append');
  });

  it('starts the lines of a log that held a source: the result is the view check’s to refuse', () => {
    expect(changed([{ op: 'append', id: 'bound', items: [{ text: [{ text: 'x' }] }] }])).toContain(
      '"source"',
    );
  });
});

describe('remove', () => {
  it('takes a component out of a list and a row out of a table', () => {
    const next = changed([
      { op: 'remove', id: 'step-1' },
      { op: 'remove', id: 'row-1' },
      { op: 'remove', id: 'detail-1' },
    ]);

    expect(next).not.toContain('step-1');
    expect(next).not.toContain('row-1');
    expect(next).not.toContain('detail-1');
  });

  it('refuses the root and a component that is not an element of a list', () => {
    expect(refusal([{ op: 'remove', id: 'root' }]).code).toBe('cannot_remove');

    const root = { type: 'confirm', id: 'ask', child: { type: 'button', id: 'yes', label: 'Yes' } };

    expect(refusal([{ op: 'remove', id: 'yes' }], root).code).toBe('cannot_remove');
  });
});

describe('every operation', () => {
  it('leaves the tree it was given as it was', () => {
    const root = sampleRoot();
    const before = JSON.stringify(root);

    changed(
      [
        { op: 'remove', id: 'step-1' },
        { op: 'append', id: 'steps', items: [{ type: 'text', id: 'b', content: 'b' }] },
        { op: 'replace', id: 'title', with: { type: 'divider' } },
      ],
      root,
    );

    expect(JSON.stringify(root)).toBe(before);
  });

  it('shares what it did not change', () => {
    const root = sampleRoot();
    const result = applied([{ op: 'remove', id: 'step-1' }], root);

    expect(result.ok && (result.root as typeof root).children).not.toBe(root.children);
    expect(result.ok && (result.root as { children: unknown[] }).children[0]).toBe(
      (root.children as unknown[])[0],
    );
  });
});

describe('where ids are looked for', () => {
  it('matches only places a component may be: an action payload with an id of its own is not one', () => {
    const root = {
      type: 'stack',
      id: 'root',
      children: [
        {
          type: 'button',
          id: 'go',
          label: 'Go',
          action: { name: 'go', payload: { id: 'target' } },
        },
        { type: 'text', id: 'target', content: 'x' },
      ],
    };

    expect(locateById({ root, id: componentIdSchema.parse('target') })).toHaveLength(1);
  });
});

describe('the places an id is looked for are the places the bounds walk counts', () => {
  const dup = { type: 'text', id: 'dup', content: 'x' };
  const holders: [string, unknown][] = [
    ['stack children', { type: 'stack', children: [dup] }],
    [
      'section actions',
      { type: 'section', title: 't', actions: [{ ...dup, type: 'button' }], children: [] },
    ],
    ['section children', { type: 'section', title: 't', children: [dup] }],
    ['list items', { type: 'list', items: [dup] }],
    ['a confirm’s child', { type: 'confirm', child: dup }],
    ['a kv value', { type: 'kv', items: [{ label: 'l', value: dup }] }],
    ['a table row', { type: 'table', columns: [], rows: [{ id: 'dup', cells: {} }] }],
    ['a row’s cell', { type: 'table', columns: [], rows: [{ id: 'r', cells: { c: dup } }] }],
    [
      'a row’s action',
      {
        type: 'table',
        columns: [],
        rows: [{ id: 'r', cells: {}, actions: [{ ...dup, type: 'button' }] }],
      },
    ],
  ];

  it.each(holders)('%s', (_name, holder) => {
    const root = { type: 'stack', children: [dup, holder] };

    expect(walkView(root).map(({ code }) => code)).toContain('duplicate_id');
    expect(locateById({ root, id: componentIdSchema.parse('dup') })).toHaveLength(2);
  });
});
