import { describe, expect, it } from 'vitest';
import { resolveCore } from '../view-fallback.utils.js';

describe('resolveCore reads a known core component strictly', () => {
  it('shows the alt of a core component that holds a key this version does not know', () => {
    expect(resolveCore({ type: 'text', content: 'x', alt: 'Shown instead', newProp: 1 })).toEqual({
      type: 'text',
      content: 'Shown instead',
    });
  });

  it('shows the marker of one without an alt: a newer writer’s extra prop is not read', () => {
    expect(resolveCore({ type: 'divider', newProp: true })).toEqual({
      type: 'text',
      content: '[divider not shown]',
      tone: 'muted',
    });
  });

  it('keeps the same component without the extra key', () => {
    expect(resolveCore({ type: 'divider' })).toEqual({ type: 'divider' });
  });
});
