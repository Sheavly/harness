import { describe, expect, it } from 'vitest';
import { componentSchema } from '../view-component.validator.js';
import { resolveCore } from '../view-fallback.utils.js';
import { viewText } from '../view-text.utils.js';

const text = (content: string) => ({ type: 'text', content });
const button = {
  type: 'button',
  id: 'danger-go',
  label: 'Delete everything',
  action: { name: 'delete' },
};
const marker = (type: string) => ({ type: 'text', content: `[${type} not shown]`, tone: 'muted' });

describe('resolveCore: an unknown component', () => {
  it('resolves to its fallback first', () => {
    const unknown = { type: 'future', fallback: text('fb'), alt: 'alt text' };

    expect(resolveCore(unknown)).toEqual(text('fb'));
  });

  it('resolves to its alt when it has no fallback', () => {
    expect(resolveCore({ type: 'future', alt: 'alt text' })).toEqual(text('alt text'));
  });

  it('resolves to a muted marker when it has neither', () => {
    expect(resolveCore({ type: 'future' })).toEqual(marker('future'));
    expect(resolveCore({ type: 'future', alt: '' })).toEqual(marker('future'));
    expect(resolveCore({ type: 'future', alt: 5 })).toEqual(marker('future'));
  });

  it.each([
    'row',
    'columns',
    'group',
    'badge',
    'metric',
    'tree',
    'tabs',
    'diff',
    'chart',
    'media',
    'embed',
    'markdown',
  ])('treats the reserved or authoring name %s as unknown', (type) => {
    expect(resolveCore({ type })).toEqual(marker(type));
  });

  it('resolves a fallback in turn: a chain of fallbacks ends at a core component or a marker', () => {
    const chain = { type: 'a', fallback: { type: 'b', fallback: { type: 'c', alt: 'end' } } };

    expect(resolveCore(chain)).toEqual(text('end'));
    expect(resolveCore({ type: 'a', fallback: { type: 'b' } })).toEqual(marker('b'));
  });

  it('cuts a fallback chain that never ends', () => {
    let node: Record<string, unknown> = { type: 'deep' };

    for (let index = 0; index < 100; index += 1) node = { type: 'deep', fallback: node };

    expect(resolveCore(node)).toEqual(marker('component'));
  });

  it('names no hostile type in its marker', () => {
    for (const type of ['<script>alert(1)</script>', 'A', 'a'.repeat(33), '', 5, null]) {
      expect(resolveCore({ type })).toEqual(marker('component'));
    }

    expect(resolveCore(null)).toEqual(marker('component'));
    expect(resolveCore('text')).toEqual(marker('component'));
  });

  it('cuts an alt to the inline cap', () => {
    const resolved = resolveCore({ type: 'future', alt: 'a'.repeat(5000) });

    expect(componentSchema.safeParse(resolved).success).toBe(true);
  });
});

describe('resolveCore: never its children', () => {
  const gate = {
    type: 'future-gate',
    children: [button, { type: 'stack', children: [button] }],
    child: button,
    items: [button],
    rows: [{ id: 'r', cells: { a: button } }],
  };

  it('does not show a nested button inside an unknown container, with a marker', () => {
    const resolved = resolveCore(gate);

    expect(JSON.stringify(resolved)).not.toContain('Delete everything');
    expect(JSON.stringify(resolved)).not.toContain('danger-go');
    expect(resolved).toEqual(marker('future-gate'));
  });

  it('does not show them with an alt either', () => {
    const resolved = resolveCore({ ...gate, alt: 'A gate' });

    expect(resolved).toEqual(text('A gate'));
    expect(viewText(resolved)).toBe('A gate');
  });

  it('shows the fallback, which is author-supplied core, and still no child', () => {
    const resolved = resolveCore({ ...gate, fallback: text('Please use the web UI') });

    expect(viewText(resolved)).toBe('Please use the web UI');
    expect(JSON.stringify(resolved)).not.toContain('Delete everything');
  });

  it('shows no button of an unknown container nested in a known one', () => {
    const resolved = resolveCore({
      type: 'stack',
      children: [text('before'), gate, text('after')],
    });

    expect(viewText(resolved)).toBe('before\n[future-gate not shown]\nafter');
  });

  it('shows no button of an unknown container two levels down in sections and lists', () => {
    const tree = {
      type: 'section',
      title: 'S',
      children: [{ type: 'list', items: [{ type: 'stack', children: [gate] }] }],
    };

    expect(JSON.stringify(resolveCore(tree))).not.toContain('Delete everything');
  });
});

describe('resolveCore: known components', () => {
  it('keeps a valid core tree as it is', () => {
    const tree = {
      type: 'stack',
      children: [
        text('a'),
        { type: 'section', title: 'S', children: [{ type: 'list', items: [text('b')] }] },
        button,
      ],
    };

    expect(resolveCore(tree)).toEqual(tree);
  });

  it('keeps a known component beside an unknown one', () => {
    expect(resolveCore({ type: 'list', items: [text('a'), { type: 'future' }] })).toEqual({
      type: 'list',
      items: [text('a'), marker('future')],
    });
  });

  it('replaces an invalid core component by its alt or a marker: nothing invalid is returned', () => {
    expect(resolveCore({ type: 'text', content: 5 })).toEqual(marker('text'));
    expect(resolveCore({ type: 'text', content: 5, alt: 'fixed' })).toEqual(text('fixed'));
    expect(resolveCore({ type: 'button', label: 'no id' })).toEqual(marker('button'));
    expect(resolveCore({ type: 'link', to: { url: 'javascript:alert(1)' } })).toEqual(
      marker('link'),
    );
  });

  it('refuses a confirm whose child is unknown, so the gate cannot lose its child and remain', () => {
    const confirm = {
      type: 'confirm',
      id: 'k',
      title: 't',
      message: 'm',
      confirmLabel: 'ok',
      tone: 'danger',
      child: { type: 'future-button' },
    };

    expect(resolveCore(confirm)).toEqual(marker('confirm'));
  });

  it('returns only components that pass the schema', () => {
    const inputs = [
      { type: 'stack', children: [{ type: 'x' }, { type: 'text' }, null, 5] },
      { type: 'list', items: 'not a list' },
      { type: 'section', children: [] },
    ];

    for (const input of inputs) {
      expect(componentSchema.safeParse(resolveCore(input)).success).toBe(true);
    }
  });

  it('keeps at most the children a container may hold', () => {
    const children = Array.from({ length: 150 }, () => text('a'));
    const resolved = resolveCore({ type: 'stack', children });

    expect(componentSchema.safeParse(resolved).success).toBe(true);
  });
});
