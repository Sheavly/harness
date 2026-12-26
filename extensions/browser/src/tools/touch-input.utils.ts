import type { TouchGesture } from '../driver/browser-driver.types.js';
import { DEFAULT_SWIPE_SPEED } from '../driver/driver.constants.js';
import { AIM_FIELDS as AIM } from './browser-tools.constants.js';
import type { TouchInput } from './browser-tools.types.js';
import { holdsOnly, targetOf } from './target-input.utils.js';

/** How far a finger moves, from a direction and a distance, or to a point: null when it is not said. */
function movement(input: TouchInput): { dx: number; dy: number } | null {
  const { direction, distance, to_x, to_y, x, y } = input;
  const toPoint = to_x !== undefined && to_y !== undefined && x !== undefined && y !== undefined;

  if (toPoint && direction === undefined && distance === undefined) {
    return { dx: to_x - x, dy: to_y - y };
  }

  if (
    direction === undefined ||
    distance === undefined ||
    to_x !== undefined ||
    to_y !== undefined
  ) {
    return null;
  }

  const sign = direction === 'up' || direction === 'left' ? -1 : 1;
  const vertical = direction === 'up' || direction === 'down';

  return { dx: vertical ? 0 : sign * distance, dy: vertical ? sign * distance : 0 };
}

function swipeOf(params: { input: TouchInput; fling: boolean }): TouchGesture | null {
  const { input, fling } = params;
  const at = targetOf(input);
  const move = movement(input);
  const allowed = [...AIM, 'direction', 'distance', 'to_x', 'to_y', 'speed'];

  if (!holdsOnly({ input, allowed }) || at === null || move === null) {
    return null;
  }

  return { kind: 'swipe', at, ...move, speed: input.speed ?? DEFAULT_SWIPE_SPEED, fling };
}

function tapOf(input: TouchInput): TouchGesture | null {
  const at = targetOf(input);
  const long = input.action === 'long_press';
  const allowed = long ? [...AIM, 'hold_ms'] : AIM;

  if (!holdsOnly({ input, allowed }) || at === null || (long && input.hold_ms === undefined)) {
    return null;
  }

  return {
    kind: 'tap',
    at,
    taps: input.action === 'double_tap' ? 2 : 1,
    holdMs: input.hold_ms ?? 0,
  };
}

/** The other gestures, which take a number each and no more. */
function turnOf(input: TouchInput): TouchGesture | null {
  const at = targetOf(input);

  if (at === null) {
    return null;
  }

  if (input.action === 'pinch') {
    const only = holdsOnly({ input, allowed: [...AIM, 'scale', 'speed'] });

    return only && input.scale !== undefined
      ? { kind: 'pinch', at, scale: input.scale, speed: input.speed ?? DEFAULT_SWIPE_SPEED }
      : null;
  }

  if (input.action === 'rotate') {
    const only = holdsOnly({ input, allowed: [...AIM, 'degrees', 'radius', 'duration_ms'] });

    return only && input.degrees !== undefined
      ? {
          kind: 'rotate',
          at,
          degrees: input.degrees,
          radius: input.radius ?? 80,
          durationMs: input.duration_ms ?? 400,
        }
      : null;
  }

  const move = movement(input);
  const only = holdsOnly({ input, allowed: [...AIM, 'direction', 'distance', 'duration_ms'] });

  return only && move !== null
    ? { kind: 'two-finger', at, ...move, durationMs: input.duration_ms ?? 400 }
    : null;
}

/** The gesture a `browser_touch` input makes, or null when it does not fit its action. */
export function gestureOf(input: TouchInput): TouchGesture | null {
  switch (input.action) {
    case 'tap':
    case 'double_tap':
    case 'long_press':
      return tapOf(input);
    case 'swipe':
      return swipeOf({ input, fling: false });
    case 'fling':
      return swipeOf({ input, fling: true });
    default:
      return turnOf(input);
  }
}
