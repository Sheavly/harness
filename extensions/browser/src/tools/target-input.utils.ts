import type { PagePoint, PageTarget } from '../driver/browser-driver.types.js';
import type { TargetFields } from './browser-tools.types.js';

/** The target a call names: an element, or a point, never both and never neither; null otherwise. */
export function targetOf(fields: TargetFields): PageTarget | null {
  const { ref, x, y } = fields;
  const point = x !== undefined && y !== undefined;
  const half = (x === undefined) !== (y === undefined);

  if (half || (ref !== undefined) === point) {
    return null;
  }

  return ref === undefined ? { kind: 'point', x: x ?? 0, y: y ?? 0 } : { kind: 'element', ref };
}

/** Whether a call holds no field but the ones named: an action takes what it needs and nothing else. */
export function holdsOnly(params: { input: object; allowed: readonly string[] }): boolean {
  return Object.entries(params.input).every(
    ([name, value]) => value === undefined || params.allowed.includes(name),
  );
}

/** A point, or none when neither coordinate is given; null when only one is. */
export function pointOf(fields: {
  x?: number | undefined;
  y?: number | undefined;
}): PagePoint | null | 'half' {
  if (fields.x === undefined && fields.y === undefined) {
    return null;
  }

  return fields.x === undefined || fields.y === undefined ? 'half' : { x: fields.x, y: fields.y };
}
