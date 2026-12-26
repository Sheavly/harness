import type { DragTarget } from '../driver/browser-driver.types.js';
import { DEFAULT_SCROLL_PIXELS } from '../driver/driver.constants.js';
import type { PointerCall, PointerInput } from './browser-tools.types.js';
import { holdsOnly, pointOf, targetOf } from './target-input.utils.js';

function scrollCall(input: PointerInput): PointerCall | null {
  const { direction, pixels, ref } = input;

  if (!holdsOnly({ input, allowed: ['action', 'direction', 'pixels', 'ref'] })) {
    return null;
  }

  if (ref !== undefined && direction === undefined && pixels === undefined) {
    return { kind: 'scroll', target: { kind: 'element', ref } };
  }

  return ref === undefined && direction !== undefined
    ? {
        kind: 'scroll',
        target: { kind: 'direction', direction, pixels: pixels ?? DEFAULT_SCROLL_PIXELS },
      }
    : null;
}

function wheelCall(input: PointerInput): PointerCall | null {
  const at = pointOf(input);

  if (!holdsOnly({ input, allowed: ['action', 'x', 'y', 'dx', 'dy'] }) || at === 'half') {
    return null;
  }

  return input.dx === undefined && input.dy === undefined
    ? null
    : { kind: 'wheel', at, dx: input.dx ?? 0, dy: input.dy ?? 0 };
}

/** Where a drag ends: on an element, at a point, or by an offset, one of the three. */
function dragEnd(input: PointerInput): DragTarget | null {
  const ends: DragTarget[] = [];
  const point = pointOf({ x: input.to_x, y: input.to_y });

  if (input.to_ref !== undefined) {
    ends.push({ kind: 'element', ref: input.to_ref });
  }

  if (point !== null && point !== 'half') {
    ends.push({ kind: 'point', ...point });
  }

  if (input.dx !== undefined || input.dy !== undefined) {
    ends.push({ kind: 'offset', dx: input.dx ?? 0, dy: input.dy ?? 0 });
  }

  return ends.length === 1 && point !== 'half' ? (ends[0] ?? null) : null;
}

function dragCall(input: PointerInput): PointerCall | null {
  const allowed = ['action', 'ref', 'x', 'y', 'to_ref', 'to_x', 'to_y', 'dx', 'dy'];
  const from = targetOf(input);
  const to = dragEnd(input);

  return holdsOnly({ input, allowed }) && from !== null && to !== null
    ? { kind: 'drag', from, to }
    : null;
}

/** The call a `browser_pointer` input makes, or null when it does not fit its action. */
export function pointerCallOf(input: PointerInput): PointerCall | null {
  const target = targetOf(input);

  switch (input.action) {
    case 'hover':
      return holdsOnly({ input, allowed: ['action', 'ref', 'x', 'y'] }) && target !== null
        ? { kind: 'hover', target }
        : null;
    case 'scroll':
      return scrollCall(input);
    case 'wheel':
      return wheelCall(input);
    case 'drag':
      return dragCall(input);
    case 'path':
      return holdsOnly({ input, allowed: ['action', 'points'] }) && input.points !== undefined
        ? { kind: 'path', points: input.points }
        : null;
  }
}
