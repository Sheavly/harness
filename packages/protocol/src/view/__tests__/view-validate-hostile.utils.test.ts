import { describe, expect, it } from 'vitest';
import { validateView, validateWireView } from '../view-validate.utils.js';

/** `levels` opaque nodes, each holding the next in `field`, under `root`: far deeper than a parse may go. */
function chainOf(params: { levels: number; field: 'children' | 'fallback'; under?: boolean }) {
  let node: unknown = { type: 'text', content: 'leaf' };

  for (let level = 0; level < params.levels; level += 1) {
    node = {
      type: 'future-chart',
      [params.field]: params.field === 'children' ? [node] : node,
    };
  }

  return params.under === true ? { type: 'stack', children: [node] } : node;
}

const validators = [
  ['validateView', validateView],
  ['validateWireView', validateWireView],
] as const;

describe.each(validators)('%s on a hostile chain of unknown components', (_name, validate) => {
  describe.each([
    ['children', 'children'],
    ['fallback', 'fallback'],
  ] as const)('through %s', (_field, field) => {
    it.each([100, 1_000, 2_000, 20_000])(
      'refuses %i levels by code, and under a known container, without throwing',
      (levels) => {
        for (const under of [false, true]) {
          const issues = validate(chainOf({ levels, field, under }));

          expect(issues.length).toBeGreaterThan(0);
          expect(issues.every(({ code, path }) => code.length > 0 && path.startsWith('root'))).toBe(
            true,
          );
        }
      },
    );
  });
});

describe('validateView on an unknown component', () => {
  it('refuses it as unknown without reading what it holds', () => {
    expect(validateView(chainOf({ levels: 1_000, field: 'children', under: true }))).toEqual([
      { path: 'root.children.0', code: 'unknown_component' },
    ]);
  });
});
