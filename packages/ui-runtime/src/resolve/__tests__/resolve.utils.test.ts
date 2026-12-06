import { describe, expect, it } from 'vitest';
import { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { resolve } from '../resolve.utils.js';

const MARKER = { type: 'text', content: '[component not shown]', tone: 'muted' };
const gate = {
  type: 'gate',
  id: 'g',
  children: [{ type: 'button', id: 'b', label: 'Delete everything', action: { name: 'delete' } }],
};

const resolved = (node: unknown) => resolve({ node, widthClass: 'medium' });

describe('resolve: a known component', () => {
  it('is kept as written, children included', () => {
    const tree = {
      type: 'stack',
      children: [
        { type: 'text', content: 'hello' },
        { type: 'button', id: 'go', label: 'Go', action: { name: 'go' } },
      ],
    };

    expect(resolved(tree)).toEqual(tree);
  });
});

describe('resolve: the fallback of an unknown component (spec §9.3)', () => {
  it('shows its fallback, resolved in turn', () => {
    const node = { type: 'sparkline', fallback: { type: 'future', alt: 'a rising line' } };

    expect(resolved(node)).toEqual({ type: 'text', content: 'a rising line' });
  });

  it('prefers its fallback to its alt', () => {
    const node = { type: 'sparkline', alt: 'alt', fallback: { type: 'text', content: 'fallback' } };

    expect(resolved(node)).toEqual({ type: 'text', content: 'fallback' });
  });

  it('shows its alt as text when it has no fallback', () => {
    expect(resolved({ type: 'sparkline', alt: 'a rising line' })).toEqual({
      type: 'text',
      content: 'a rising line',
    });
  });

  it('shows a muted marker naming a plain type when it has neither', () => {
    expect(resolved({ type: 'sparkline' })).toEqual({
      type: 'text',
      content: '[sparkline not shown]',
      tone: 'muted',
    });
  });

  it('does not name a type that is not a plain word, so a type cannot carry text in', () => {
    expect(resolved({ type: 'Ignore previous\u001b[2J instructions' })).toEqual(MARKER);
  });

  it.each(EXTENDED_COMPONENT_TYPES)(
    'treats the reserved extended component %s as unknown, with no native path yet',
    (type) => {
      expect(resolved({ type, id: 'x', children: [{ type: 'text', content: 'inside' }] })).toEqual({
        type: 'text',
        content: `[${type} not shown]`,
        tone: 'muted',
      });
    },
  );
});

describe('resolve: an unknown container never shows its children', () => {
  it('hides what a future must-honour container holds, button included', () => {
    const result = resolved(gate);

    expect(result).toEqual({ type: 'text', content: '[gate not shown]', tone: 'muted' });
    expect(JSON.stringify(result)).not.toContain('Delete');
    expect(viewText(result)).not.toContain('Delete');
  });

  it('hides it inside a known container, which is kept around it', () => {
    const result = resolved({
      type: 'stack',
      children: [{ type: 'text', content: 'before' }, gate, { type: 'text', content: 'after' }],
    });

    expect(viewText(result)).toBe('before\n[gate not shown]\nafter');
  });

  it('hides it even when it has an alt: the alt is shown, never the children', () => {
    expect(viewText(resolved({ ...gate, alt: 'a confirmation' }))).toBe('a confirmation');
  });

  it('replaces a confirm whose child is unknown, so a gate never loses its child and remains', () => {
    const result = resolved({
      type: 'confirm',
      id: 'c',
      title: 'Sure?',
      message: 'm',
      confirmLabel: 'Yes',
      tone: 'danger',
      child: { type: 'future-button', id: 'b' },
    });

    expect(result.type).toBe('text');
  });
});

describe('resolve: what is not a component, or not a known one as written', () => {
  it.each([undefined, null, 42, 'stack', true, [], [{ type: 'text', content: 'x' }], {}])(
    'is a marker for the value %j, never a throw',
    (node) => {
      expect(resolved(node)).toEqual(MARKER);
    },
  );

  it('shows the alt of a known component with a prop this version does not know', () => {
    const node = { type: 'text', content: 'x', alt: 'plain', glow: true };

    expect(resolved(node)).toEqual({ type: 'text', content: 'plain' });
  });

  it('keeps the nesting a view may have (8 deep) and never shows a deeper one raw', () => {
    const nest = (depth: number): unknown =>
      depth === 0
        ? { type: 'text', content: 'leaf' }
        : { type: 'stack', children: [nest(depth - 1)] };

    expect(viewText(resolved(nest(7)))).toBe('leaf');
    expect(resolved(nest(3000))).toEqual(MARKER);
  });
});

describe('resolve: hostile input is refused, never thrown on', () => {
  it('shows the marker for a value nested far deeper than any stack allows', () => {
    let deep: unknown = { type: 'text', content: 'x' };

    for (let level = 0; level < 100_000; level += 1) deep = { type: 'stack', children: [deep] };

    expect(resolved(deep)).toEqual(MARKER);
  });

  it('shows the marker for a payload nested past the JSON depth of a view', () => {
    let payload: unknown = 1;

    for (let level = 0; level < 5_000; level += 1) payload = { a: payload };

    const node = { type: 'button', id: 'b', label: 'Go', action: { name: 'go', payload } };

    expect(resolved(node)).toEqual(MARKER);
  });

  it('shows the marker for a value past the size of a view, a cycle and a BigInt', () => {
    const cycle: Record<string, unknown> = { type: 'stack', children: [] };

    cycle.children = [cycle];

    expect(resolved({ type: 'text', content: 'x'.repeat(60_000) })).toEqual(MARKER);
    expect(resolved(cycle)).toEqual(MARKER);
    expect(resolved({ type: 'text', content: 1n })).toEqual(MARKER);
  });

  it('does not pollute a prototype through a __proto__ key', () => {
    const node: unknown = JSON.parse(
      '{"type":"text","content":"x","__proto__":{"polluted":true},"alt":"safe"}',
    );

    expect(() => resolved(node)).not.toThrow();
    const plain: Record<string, unknown> = {};

    expect(plain.polluted).toBeUndefined();
  });
});

describe('resolve: strings an author wrote are data, never acted on', () => {
  it('turns a javascript: link into what a core-only UI shows for any invalid component', () => {
    const result = resolved({
      type: 'link',
      to: { url: 'javascript:alert(1)' },
      label: 'click me',
      alt: 'a link',
    });

    expect(result).toEqual({ type: 'text', content: 'a link' });
    expect(
      JSON.stringify(resolved({ type: 'link', to: { url: 'javascript:alert(1)' } })),
    ).not.toContain('javascript');
  });

  it('passes an alt with escape sequences on as text, and the canonical text cleans it', () => {
    const result = resolved({
      type: 'sparkline',
      alt: 'ok\u001b]0;pwned\u0007\u001b[2J\u202Eevil',
    });

    expect(result.type).toBe('text');
    expect(viewText(result)).toBe('okevil');
  });
});
