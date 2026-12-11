import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { withLiveLogs } from '../../text/text-live.utils.js';
import { coreSamples } from '../../testing/core-samples.fake.js';
import { childrenHeld, withChildrenHeld } from '../held-children.utils.js';
import type { LiveReader } from '../live.types.js';

type Path = (string | number)[];

const reader: LiveReader = { snapshot: () => ({ status: 'live', lines: ['x'], version: 1 }) };
const boundLog = { type: 'log', source: { kind: 'node-output', node: 'c1' } };

function isComponent(value: unknown): boolean {
  const type = (value as { type?: unknown } | null)?.type;

  return typeof type === 'string' && (CORE_COMPONENT_TYPES as readonly string[]).includes(type);
}

/** Where a component stands inside another in a sample, as paths of keys and indices. */
function slotsOf(root: unknown): Path[] {
  const slots: Path[] = [];
  const pending: { value: unknown; path: Path }[] = [{ value: root, path: [] }];

  for (let next = pending.pop(); next; next = pending.pop()) {
    const { value, path } = next;

    if (path.length > 0 && isComponent(value)) slots.push(path);

    if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        pending.push({ value: inner, path: [...path, Array.isArray(value) ? Number(key) : key] });
      }
    }
  }

  return slots;
}

/** A copy of `sample` with a bound log where `path` says a component stands. */
function withBoundLogAt(params: { sample: Record<string, unknown>; path: Path }): ViewComponent {
  const copy: Record<string, unknown> = structuredClone(params.sample);
  let holder: unknown = copy;

  for (const step of params.path.slice(0, -1)) holder = (holder as Record<string, unknown>)[step];

  Reflect.set(holder as object, params.path.at(-1) as string, structuredClone(boundLog));

  return copy as unknown as ViewComponent;
}

describe('where a log can stand, derived from the wire schemas', () => {
  const placed = Object.entries(coreSamples()).flatMap(([type, sample]) =>
    slotsOf(sample).flatMap((path) => {
      const view = withBoundLogAt({ sample, path });

      // The schemas decide: a slot a bound log is valid in is a place a UI has to look in.
      return validateView(view).length === 0 ? [{ type, path: path.join('.'), view }] : [];
    }),
  );

  it('finds the containers that hold components a log may be one of', () => {
    const types = new Set(placed.map(({ type }) => type));

    expect([...types].sort()).toEqual(expect.arrayContaining(['list', 'section', 'stack']));
  });

  it.each(placed.map((slot) => [`${slot.type} at ${slot.path}`, slot.view] as const))(
    'draws the bound log of a %s through its reader, so the walk reaches it',
    (_name, view) => {
      const drawn = JSON.stringify(withLiveLogs({ component: view, live: reader }));

      expect(drawn).not.toContain('"source"');
    },
  );

  it('names as held every child of the containers it looks in', () => {
    const stack: ViewComponent = { type: 'stack', children: [{ type: 'divider' }] };
    const list: ViewComponent = { type: 'list', items: [{ type: 'divider' }] };

    expect(childrenHeld(stack)).toHaveLength(1);
    expect(childrenHeld(list)).toHaveLength(1);
    expect(childrenHeld({ type: 'divider' })).toEqual([]);
  });

  it('returns the same object when no child changed and a copy when one did', () => {
    const stack: ViewComponent = { type: 'stack', children: [{ type: 'divider' }] };
    const swapped = withChildrenHeld({ component: stack, map: () => ({ type: 'divider' }) });

    expect(withChildrenHeld({ component: stack, map: (child) => child })).toBe(stack);
    expect(swapped).not.toBe(stack);
  });
});
