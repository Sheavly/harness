import type { ToolContext } from '@sheavly/core/tool/tool.types';
import type {
  DragTarget,
  PagePoint,
  ScrollTarget,
  PageTarget,
} from '../driver/browser-driver.types.js';
import type { BrowserFleet } from '../session/browser-fleet.service.js';
import type { BrowserSettings } from '../settings/browser-settings.types.js';

/** The call a tool runs for: its abort signal and the call's own context. */
export type Execution = { signal: AbortSignal; context: ToolContext };

/** What the browser tools are made from. */
export type BrowserToolsServices = {
  /** The browsers, one for each agent: a call uses the one of the session that made it. */
  browsers: BrowserFleet;
  settings: BrowserSettings;
  /** Told of a failure a tool turned into a fixed message, so it is not lost. */
  onProblem: (caughtError: unknown) => void;
};

/** What a call says it aims at. */
export type TargetFields = {
  ref?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
};

/** What a call of `browser_pointer` says, whatever its action. */
export type PointerInput = TargetFields & {
  action: 'hover' | 'scroll' | 'wheel' | 'drag' | 'path';
  direction?: 'up' | 'down' | 'left' | 'right' | undefined;
  pixels?: number | undefined;
  to_ref?: string | undefined;
  to_x?: number | undefined;
  to_y?: number | undefined;
  dx?: number | undefined;
  dy?: number | undefined;
  points?: PagePoint[] | undefined;
};

/** The call to make on the page, made from a pointer input that was checked against its action. */
export type PointerCall =
  | { kind: 'hover'; target: PageTarget }
  | { kind: 'scroll'; target: ScrollTarget }
  | { kind: 'wheel'; at: PagePoint | null; dx: number; dy: number }
  | { kind: 'drag'; from: PageTarget; to: DragTarget }
  | { kind: 'path'; points: PagePoint[] };

/** What a call of `browser_touch` says, whatever its action. */
export type TouchInput = TargetFields & {
  action:
    'tap' | 'double_tap' | 'long_press' | 'swipe' | 'fling' | 'pinch' | 'two_finger' | 'rotate';
  hold_ms?: number | undefined;
  direction?: 'up' | 'down' | 'left' | 'right' | undefined;
  distance?: number | undefined;
  to_x?: number | undefined;
  to_y?: number | undefined;
  speed?: number | undefined;
  scale?: number | undefined;
  degrees?: number | undefined;
  radius?: number | undefined;
  duration_ms?: number | undefined;
};

/** What a call of `browser_resize` says. */
export type DeviceInput = {
  width?: number | undefined;
  height?: number | undefined;
  touch?: boolean | undefined;
  mobile?: boolean | undefined;
  device_scale_factor?: number | undefined;
  preset?: 'phone' | 'tablet' | 'desktop' | undefined;
};
