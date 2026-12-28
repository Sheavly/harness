import type { ClickOptions, DeviceSpec, PageTarget } from '../driver/browser-driver.types.js';

/** One plain click with the left button: what `browser_click` makes of a call that names nothing else. */
export function clickOnce(): ClickOptions {
  return { button: 'left', clicks: 1, holdMs: 0, shift: false };
}

/** The element a snapshot named. */
/** The point of the page area at `x` and `y`, as a target. */
export function at(x: number, y: number): PageTarget {
  return { kind: 'point', x, y };
}

export function element(ref: string): PageTarget {
  return { kind: 'element', ref };
}

/** A page area of a plain size: no touch, no phone, no sharper screen. */
export function plainDevice(width: number, height: number): DeviceSpec {
  return { width, height, touch: false, mobile: false, deviceScaleFactor: 1 };
}
