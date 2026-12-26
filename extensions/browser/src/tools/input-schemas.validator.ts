import { z } from 'zod';
import {
  ELEMENT_REF_PATTERN,
  MAX_WHEEL_DELTA,
  VIEWPORT_LIMITS,
} from '../driver/driver.constants.js';

/** A reference as a snapshot writes it: letters and digits only, so it can name nothing else. */
export const refField = z.string().regex(ELEMENT_REF_PATTERN);

/** A coordinate of the page area, in whole pixels: no point is aimed past the largest page area. */
export const xField = z.number().int().min(0).max(VIEWPORT_LIMITS.maxWidth);
export const yField = z.number().int().min(0).max(VIEWPORT_LIMITS.maxHeight);

/** How far a pointer or a wheel moves, in whole pixels either way. */
export const deltaField = z.number().int().min(-MAX_WHEEL_DELTA).max(MAX_WHEEL_DELTA);

/** The four ways of a scroll or a swipe. */
export const directionField = z.enum(['up', 'down', 'left', 'right']);
