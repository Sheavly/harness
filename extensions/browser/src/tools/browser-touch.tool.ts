import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import {
  MAX_HOLD_MS,
  MAX_PINCH_SCALE,
  MAX_ROTATE_DEGREES,
  MAX_TOUCH_DISTANCE,
  MAX_TOUCH_RADIUS,
  MAX_TOUCH_SPEED,
  MIN_PINCH_SCALE,
  MIN_TOUCH_DURATION_MS,
  MIN_TOUCH_SPEED,
} from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { ACTION_INPUT_MESSAGE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, INPUT_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { directionField, refField, xField, yField } from './input-schemas.validator.js';
import { gestureOf } from './touch-input.utils.js';

/** `browser_touch`: taps, swipes, flings, pinches, two-finger scrolls and rotations, as touch events. */
export function createBrowserTouchTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_touch',
    description: INPUT_DESCRIPTIONS.touch,
    inputSchema: z.strictObject({
      action: z
        .enum([
          'tap',
          'double_tap',
          'long_press',
          'swipe',
          'fling',
          'pinch',
          'two_finger',
          'rotate',
        ])
        .describe(BROWSER_PROMPTS.action),
      ref: refField.optional().describe(BROWSER_PROMPTS.ref),
      x: xField.optional().describe(BROWSER_PROMPTS.x),
      y: yField.optional().describe(BROWSER_PROMPTS.y),
      hold_ms: z.number().int().min(0).max(MAX_HOLD_MS).optional().describe(BROWSER_PROMPTS.holdMs),
      direction: directionField.optional().describe(BROWSER_PROMPTS.direction),
      distance: z
        .number()
        .int()
        .min(1)
        .max(MAX_TOUCH_DISTANCE)
        .optional()
        .describe(BROWSER_PROMPTS.distance),
      to_x: xField.optional().describe(BROWSER_PROMPTS.toX),
      to_y: yField.optional().describe(BROWSER_PROMPTS.toY),
      speed: z
        .number()
        .int()
        .min(MIN_TOUCH_SPEED)
        .max(MAX_TOUCH_SPEED)
        .optional()
        .describe(BROWSER_PROMPTS.speed),
      scale: z
        .number()
        .min(MIN_PINCH_SCALE)
        .max(MAX_PINCH_SCALE)
        .optional()
        .describe(BROWSER_PROMPTS.scale),
      degrees: z
        .number()
        .min(-MAX_ROTATE_DEGREES)
        .max(MAX_ROTATE_DEGREES)
        .optional()
        .describe(BROWSER_PROMPTS.degrees),
      radius: z
        .number()
        .int()
        .min(10)
        .max(MAX_TOUCH_RADIUS)
        .optional()
        .describe(BROWSER_PROMPTS.radius),
      duration_ms: z
        .number()
        .int()
        .min(MIN_TOUCH_DURATION_MS)
        .max(MAX_HOLD_MS)
        .optional()
        .describe(BROWSER_PROMPTS.durationMs),
    }),
    execute: async ({ input, signal, context }) => {
      const gesture = gestureOf(input);

      if (gesture === null) {
        throw new ToolCallError({ reason: 'invalid_input', message: ACTION_INPUT_MESSAGE });
      }

      const location = await runBrowserAction({
        services,
        tool: 'browser_touch',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.touch({ gesture, signal }),
      });

      return describeAction({ done: 'Done.', location });
    },
  });
}
