import { describe, expect, it } from 'vitest';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import type { Child, LinkProps } from '../builders.types.js';
import { ui } from '../builders.utils.js';

/** A tree the wire accepts: a builder's output is checked inside a stack, as a view's root. */
function expectWire(...children: Child[]) {
  expect(validateView(ui.stack(...children))).toEqual([]);
}

const rerun = { id: 'rerun', label: 'Rerun', action: 'rerun-failed' } as const;

describe('ui.stack, ui.section and ui.list', () => {
  it('takes its children as arguments and equals the hand-written tree', () => {
    const tree = ui.stack(ui.divider(), ui.text({ content: 'hi' }));

    expect(tree).toEqual({
      type: 'stack',
      children: [{ type: 'divider' }, { type: 'text', content: 'hi' }],
    });
    expect(validateView(tree)).toEqual([]);
  });

  it('takes its own props as a first argument that is not a component', () => {
    expect(ui.stack({ id: 's', gap: 'small' }, ui.divider())).toEqual({
      id: 's',
      gap: 'small',
      type: 'stack',
      children: [{ type: 'divider' }],
    });
  });

  it('drops false, null, undefined, 0 and the empty string, and keeps every component', () => {
    const tree = ui.stack(false, ui.divider(), null, undefined, 0, '', ui.divider());

    expect(tree.children).toEqual([{ type: 'divider' }, { type: 'divider' }]);
  });

  it('drops a falsy first argument instead of reading it as props', () => {
    expect(ui.stack(false, ui.divider()).children).toEqual([{ type: 'divider' }]);
    expect(ui.stack(0, ui.divider()).children).toEqual([{ type: 'divider' }]);
  });

  it('does not read an array as props: it is a child, refused by the wire at its own path', () => {
    // TypeScript refuses an array here; a JavaScript caller can still pass one.
    const misused = [ui.divider(), ui.divider()] as unknown as Child;
    const tree = ui.stack(misused, ui.divider());

    expect(tree).toEqual({ type: 'stack', children: [misused, { type: 'divider' }] });
    expect(validateView(tree)).toContainEqual({ path: 'root.children.0', code: 'invalid_type' });
  });

  it('is an empty stack with no arguments', () => {
    expect(ui.stack()).toEqual({ type: 'stack', children: [] });
    expect(validateView(ui.stack())).toEqual([]);
  });

  it('builds a section with its props first, and drops falsy children', () => {
    const tree = ui.section({ title: 'Tests', level: 2, collapsible: 'open' }, false, ui.divider());

    expect(tree).toEqual({
      type: 'section',
      title: 'Tests',
      level: 2,
      collapsible: 'open',
      children: [{ type: 'divider' }],
    });
    expectWire(tree);
  });

  it('puts the actions of a section among its props', () => {
    const tree = ui.section({ title: 'T', actions: [ui.button(rerun)] });

    expect(tree.actions).toEqual([
      { type: 'button', id: 'rerun', label: 'Rerun', action: { name: 'rerun-failed' } },
    ]);
    expectWire(tree);
  });

  it('builds a list whose children are its items, ordered or not', () => {
    const tree = ui.list(
      { ordered: true },
      ui.text({ content: 'a' }),
      false,
      ui.text({ content: 'b' }),
    );

    expect(tree).toEqual({
      type: 'list',
      ordered: true,
      items: [
        { type: 'text', content: 'a' },
        { type: 'text', content: 'b' },
      ],
    });
    expect(ui.list(ui.divider())).toEqual({ type: 'list', items: [{ type: 'divider' }] });
    expectWire(tree);
  });
});

describe('the content builders', () => {
  it('builds a divider, with or without props', () => {
    expect(ui.divider()).toEqual({ type: 'divider' });
    expect(ui.divider({ id: 'd' })).toEqual({ type: 'divider', id: 'd' });
  });

  it('builds a text', () => {
    const tree = ui.text({
      content: [{ text: 'ok', tone: 'success' }],
      size: 'large',
      wrap: 'wrap',
    });

    expect(tree).toEqual({
      type: 'text',
      content: [{ text: 'ok', tone: 'success' }],
      size: 'large',
      wrap: 'wrap',
    });
    expectWire(tree);
  });

  it('builds a code', () => {
    const tree = ui.code({
      text: 'a = 1',
      language: 'ts',
      startLine: 3,
      highlight: [{ from: 3, to: 3 }],
    });

    expect(tree).toEqual({
      type: 'code',
      text: 'a = 1',
      language: 'ts',
      startLine: 3,
      highlight: [{ from: 3, to: 3 }],
    });
    expectWire(tree);
  });

  it('builds a kv', () => {
    const tree = ui.kv({
      items: [
        { label: 'a', value: '1' },
        { label: 'b', value: ui.text({ content: 'x' }) },
      ],
    });

    expect(tree).toEqual({
      type: 'kv',
      items: [
        { label: 'a', value: '1' },
        { label: 'b', value: { type: 'text', content: 'x' } },
      ],
    });
    expectWire(tree);
  });

  it('builds a progress', () => {
    const tree = ui.progress({
      id: 'bar',
      value: { done: 5, total: 10 },
      label: 'tests',
      state: 'running',
    });

    expect(tree).toEqual({
      type: 'progress',
      id: 'bar',
      value: { done: 5, total: 10 },
      label: 'tests',
      state: 'running',
    });
    expectWire(tree);
  });

  it('builds a link to a URL, an attachment, a node and a view', () => {
    const targets: LinkProps['to'][] = [
      { url: 'https://example.com/a' },
      { attachment: 'att-1' },
      { node: 'node-1' },
      { view: 'run' },
    ];

    for (const to of targets) {
      const tree = ui.link({ to, label: 'go' });

      expect(tree).toEqual({ type: 'link', to, label: 'go' });
    }

    expectWire(ui.link({ to: { url: 'https://example.com' } }), ui.link({ to: { view: 'run' } }));
  });

  it('builds an image', () => {
    const tree = ui.image({ attachment: 'att-1', alt: 'a chart', size: 'small' });

    expect(tree).toEqual({ type: 'image', attachment: 'att-1', alt: 'a chart', size: 'small' });
  });

  it('builds a log of a bound source, which is the wire log', () => {
    const tree = ui.log({
      source: { kind: 'node-output', node: 'node-1' },
      tail: 200,
      follow: true,
    });

    expect(tree).toEqual({
      type: 'log',
      source: { kind: 'node-output', node: 'node-1' },
      tail: 200,
      follow: true,
    });
    expectWire(tree);
  });

  it('builds a log of raw lines, which is an authoring shape the wire refuses until it is normalised', () => {
    const tree = ui.log({
      lines: [{ text: '\u001b[31mred\u001b[0m', tone: 'danger' }],
      ansi: 'sgr',
    });

    expect(tree).toEqual({
      type: 'log',
      lines: [{ text: '\u001b[31mred\u001b[0m', tone: 'danger' }],
      ansi: 'sgr',
    });
    expect(validateView(ui.stack(tree)).length).toBeGreaterThan(0);
  });
});

describe('the table builders', () => {
  it('builds a table', () => {
    const tree = ui.table({
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ id: 'r1', cells: { name: 'a' } }],
      caption: 'Files',
    });

    expect(tree).toEqual({
      type: 'table',
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ id: 'r1', cells: { name: 'a' } }],
      caption: 'Files',
    });
    expectWire(tree);
  });

  it('builds a table from rows: cells for the named columns, a key alone labelled by itself', () => {
    const tree = ui.table.fromRows(
      [
        { name: 'a', size: 3, extra: 'left out' },
        { name: 'b', size: null },
      ],
      ['name', { key: 'size', label: 'Size', align: 'end', format: 'bytes' }],
    );

    expect(tree).toEqual({
      type: 'table',
      columns: [
        { key: 'name', label: 'name' },
        { key: 'size', label: 'Size', align: 'end', format: 'bytes' },
      ],
      rows: [
        { id: 'r0', cells: { name: 'a', size: 3 } },
        { id: 'r1', cells: { name: 'b', size: null } },
      ],
    });
    expectWire(tree);
  });

  it('leaves out a cell the row lacks or holds as undefined, and reads own properties only', () => {
    const tree = ui.table.fromRows([{ a: undefined }, {}], ['a', 'constructor']);

    expect(tree.rows).toEqual([
      { id: 'r0', cells: {} },
      { id: 'r1', cells: {} },
    ]);
  });

  it('takes the row ids and the other props of the table from the options', () => {
    const tree = ui.table.fromRows([{ name: 'a' }], ['name'], {
      rowId: (row, index) =>
        `file-${String(index)}-${typeof row.name === 'string' ? row.name : ''}`,
      caption: 'Files',
      empty: 'none',
    });

    expect(tree).toEqual({
      type: 'table',
      caption: 'Files',
      empty: 'none',
      columns: [{ key: 'name', label: 'name' }],
      rows: [{ id: 'file-0-a', cells: { name: 'a' } }],
    });
    expectWire(tree);
  });

  it('keeps components in cells', () => {
    const tree = ui.table.fromRows(
      [{ state: ui.text({ content: 'ok', tone: 'success' }) }],
      ['state'],
    );

    expect(tree.rows[0]?.cells.state).toEqual({ type: 'text', content: 'ok', tone: 'success' });
    expectWire(tree);
  });
});

describe('the interaction builders', () => {
  it('reads an action given as a name as { name }', () => {
    expect(ui.button(rerun)).toEqual({
      type: 'button',
      id: 'rerun',
      label: 'Rerun',
      action: { name: 'rerun-failed' },
    });
  });

  it('keeps an action given whole, with its payload', () => {
    const action = { name: 'open', payload: { file: 'a.ts' } };

    expect(ui.button({ id: 'open', label: 'Open', action, style: 'primary' })).toEqual({
      type: 'button',
      id: 'open',
      label: 'Open',
      action,
      style: 'primary',
    });
    expectWire(ui.button({ id: 'open', label: 'Open', action }));
  });

  it('builds a form whose submit and cancel actions may be names', () => {
    const tree = ui.form({
      id: 'f',
      title: 'New',
      fields: [{ kind: 'toggle', name: 'on', label: 'On' }],
      submit: { label: 'Save', action: 'save' },
      cancel: { label: 'Back', action: 'back' },
    });

    expect(tree).toEqual({
      type: 'form',
      id: 'f',
      title: 'New',
      fields: [{ kind: 'toggle', name: 'on', label: 'On' }],
      submit: { label: 'Save', action: { name: 'save' } },
      cancel: { label: 'Back', action: { name: 'back' } },
    });
    expectWire(tree);
  });

  it('builds a form with a cancel that has no action, and one with no cancel at all', () => {
    const base = { id: 'f', fields: [], submit: { label: 'Go', action: 'go' } };

    expect(ui.form({ ...base, cancel: { label: 'Close' } }).cancel).toEqual({ label: 'Close' });
    expect('cancel' in ui.form(base)).toBe(false);
  });

  it('builds a choice', () => {
    const options = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', description: 'second', tone: 'info' },
    ] as const;
    const tree = ui.choice({
      id: 'c',
      prompt: 'Which?',
      options: [...options],
      multiple: { min: 1 },
      action: 'pick',
    });

    expect(tree).toEqual({
      type: 'choice',
      id: 'c',
      prompt: 'Which?',
      options,
      multiple: { min: 1 },
      action: { name: 'pick' },
    });
    expectWire(tree);
  });

  it('builds a confirm around a button', () => {
    const tree = ui.confirm({
      id: 'gate',
      title: 'Delete?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
      child: ui.button({ id: 'del', label: 'Delete', action: 'delete', style: 'danger' }),
    });

    expect(tree).toEqual({
      type: 'confirm',
      id: 'gate',
      title: 'Delete?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
      child: {
        type: 'button',
        id: 'del',
        label: 'Delete',
        action: { name: 'delete' },
        style: 'danger',
      },
    });
    expectWire(tree);
  });
});

describe('what a builder is', () => {
  const build = () =>
    ui.stack(
      ui.section({ title: 'T' }, ui.button(rerun), ui.list({ ordered: true }, ui.divider())),
      ui.form({ id: 'f', fields: [], submit: { label: 'Go', action: 'go' } }),
    );

  it('plain JSON: a view survives a round trip through JSON unchanged', () => {
    const tree = build();

    expect(JSON.parse(JSON.stringify(tree))).toEqual(tree);
  });

  it('pure: the same call gives an equal tree, and the arguments are left as they were', () => {
    const props = Object.freeze({ title: 'T' });
    const child = Object.freeze(ui.divider());
    const first = ui.section(props, child);
    const second = ui.section(props, child);

    expect(second).toEqual(first);
    expect(second.children).not.toBe(first.children);
    expect(props).toEqual({ title: 'T' });
    expect(build()).toEqual(build());
  });

  it('fills no default of its own: only what was written is in the output', () => {
    expect(ui.section({ title: 'T' })).toEqual({ type: 'section', title: 'T', children: [] });
    expect(ui.progress({ state: 'done' })).toEqual({ type: 'progress', state: 'done' });
  });
});
