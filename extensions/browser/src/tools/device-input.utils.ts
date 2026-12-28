import type { DeviceSpec } from '../driver/browser-driver.types.js';
import { DEVICE_PRESETS } from './browser-tools.constants.js';
import type { DeviceInput } from './browser-tools.types.js';

/** The device a call asks for: a preset the other fields change, or a size with them; null with neither. */
export function deviceOf(input: DeviceInput): DeviceSpec | null {
  const base = input.preset === undefined ? undefined : DEVICE_PRESETS[input.preset];
  const width = input.width ?? base?.width;
  const height = input.height ?? base?.height;

  if (width === undefined || height === undefined) {
    return null;
  }

  return {
    width,
    height,
    touch: input.touch ?? base?.touch ?? false,
    mobile: input.mobile ?? base?.mobile ?? false,
    deviceScaleFactor: input.device_scale_factor ?? base?.deviceScaleFactor ?? 1,
  };
}
