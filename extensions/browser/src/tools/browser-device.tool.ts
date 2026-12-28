import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { DEVICE_SCALE_LIMITS, VIEWPORT_LIMITS } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { DEVICE_MESSAGE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, RESIZE_DESCRIPTION } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { deviceOf } from './device-input.utils.js';

/** `browser_resize`: what the page area is like: its size, touch, a phone's layout, how sharp. */
export function createBrowserResizeTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_resize',
    description: RESIZE_DESCRIPTION,
    inputSchema: z.strictObject({
      width: z
        .number()
        .int()
        .min(VIEWPORT_LIMITS.minWidth)
        .max(VIEWPORT_LIMITS.maxWidth)
        .optional()
        .describe(BROWSER_PROMPTS.width),
      height: z
        .number()
        .int()
        .min(VIEWPORT_LIMITS.minHeight)
        .max(VIEWPORT_LIMITS.maxHeight)
        .optional()
        .describe(BROWSER_PROMPTS.height),
      touch: z.boolean().optional().describe(BROWSER_PROMPTS.touch),
      mobile: z.boolean().optional().describe(BROWSER_PROMPTS.mobile),
      device_scale_factor: z
        .number()
        .min(DEVICE_SCALE_LIMITS.min)
        .max(DEVICE_SCALE_LIMITS.max)
        .optional()
        .describe(BROWSER_PROMPTS.deviceScaleFactor),
      preset: z.enum(['phone', 'tablet', 'desktop']).optional().describe(BROWSER_PROMPTS.preset),
    }),
    execute: async ({ input, signal, context }) => {
      const device = deviceOf(input);

      if (device === null) {
        throw new ToolCallError({ reason: 'invalid_input', message: DEVICE_MESSAGE });
      }

      const location = await runBrowserAction({
        services,
        tool: 'browser_resize',
        execution: { signal, context },
        needsBrowser: true,
        run: async (page) => {
          await page.resize({ device, signal });

          return page.location();
        },
      });
      const kind = device.touch ? ', touch on' : '';

      return describeAction({
        done: `The page area is now ${device.width} by ${device.height} pixels${kind}.`,
        location,
      });
    },
  });
}
