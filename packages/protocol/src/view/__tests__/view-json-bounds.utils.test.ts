import { describe, expect, it } from 'vitest';
import { MAX_VIEW_DATA_BYTES } from '../../views/views.constants.js';
import { CHOICE_VALUES_KEY, MAX_VIEW_JSON_DEPTH } from '../view.constants.js';
import { actionInvocationSchema } from '../view.validator.js';
import { componentSchema } from '../view-component.validator.js';
import { isJsonWithinBounds } from '../view-json-bounds.utils.js';
import { validateView } from '../view-validate.utils.js';

type Shape = 'array' | 'object';

/** A value nested `depth` levels, built without recursion. */
function nested(params: { shape: Shape; depth: number }): unknown {
  let value: unknown = null;

  for (let level = 1; level < params.depth; level += 1) {
    value = params.shape === 'array' ? [value] : { a: value };
  }

  return value;
}

const depths = [2000, 20_000, 100_000];
const shapes: Shape[] = ['array', 'object'];
const cases = depths.flatMap((depth) => shapes.map((shape) => ({ depth, shape })));

function button(payload: unknown) {
  return { type: 'button', id: 'b', label: 'b', action: { name: 'x', payload } };
}

describe('the bounds of the JSON a view carries', () => {
  it('are met up to the size and depth, and not beyond either', () => {
    const maxBytes = MAX_VIEW_DATA_BYTES;

    expect(isJsonWithinBounds({ value: { a: [1, { b: null }] }, maxBytes })).toBe(true);
    expect(isJsonWithinBounds({ value: 'x'.repeat(maxBytes), maxBytes })).toBe(false);
    expect(
      isJsonWithinBounds({
        value: nested({ shape: 'array', depth: MAX_VIEW_JSON_DEPTH }),
        maxBytes,
      }),
    ).toBe(true);
    expect(
      isJsonWithinBounds({
        value: nested({ shape: 'array', depth: MAX_VIEW_JSON_DEPTH + 1 }),
        maxBytes,
      }),
    ).toBe(false);
  });

  it('name the key a choice submits its selection under', () => {
    expect(CHOICE_VALUES_KEY).toBe('selected');
  });
});

describe.each(cases)('an action payload $depth levels of $shape deep', ({ depth, shape }) => {
  const payload = nested({ shape, depth });

  it('is refused by the component schema as too_big, never thrown', () => {
    const result = componentSchema.safeParse(button(payload));

    expect(result.success).toBe(false);
    expect(result.error?.issues.map(({ code }) => code)).toContain('too_big');
  });

  it('is refused by validateView as too_big, never thrown', () => {
    // At the payload, or at the root when the whole view is already over its size.
    expect(validateView(button(payload)).map(({ code }) => code)).toContain('too_big');
  });

  it('is refused by the invocation schema, in the payload and in the values', () => {
    const base = { view: 'run', component: 'rerun' };

    expect(actionInvocationSchema.safeParse({ ...base, payload }).success).toBe(false);
    expect(actionInvocationSchema.safeParse({ ...base, values: { a: payload } }).success).toBe(
      false,
    );
  });
});

describe('an action payload at the depth bound', () => {
  it('is accepted by the component schema and the invocation schema', () => {
    const payload = nested({ shape: 'object', depth: MAX_VIEW_JSON_DEPTH });

    expect(componentSchema.safeParse(button(payload)).success).toBe(true);
    expect(validateView(button(payload))).toEqual([]);
    expect(
      actionInvocationSchema.safeParse({ view: 'run', component: 'rerun', payload }).success,
    ).toBe(true);
  });
});
