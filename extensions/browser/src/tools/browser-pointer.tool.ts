import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { DriverPage } from '../driver/browser-driver.types.js';
import { MAX_PATH_POINTS, MAX_SCROLL_PIXELS } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { ACTION_INPUT_MESSAGE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, INPUT_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices, PointerCall } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { deltaField, directionField, refField, xField, yField } from './input-schemas.validator.js';
import { pointerCallOf } from './pointer-input.utils.js';

/** Makes the call on the page, and says in one word what was done. */
async function perform(params: { page: DriverPage; call: PointerCall; signal: AbortSignal }) {
  const { page, call, signal } = params;

  switch (call.kind) {
    case 'hover':
      return { done: 'Hovered.', location: await page.hover({ target: call.target, signal }) };
    case 'scroll':
      return { done: 'Scrolled.', location: await page.scroll({ target: call.target, signal }) };
    case 'wheel':
      return {
        done: 'The wheel turned.',
        location: await page.wheel({ at: call.at, dx: call.dx, dy: call.dy, signal }),
      };
    case 'drag':
      return {
        done: 'Dragged.',
        location: await page.drag({ from: call.from, to: call.to, signal }),
      };
    case 'path':
      return {
        done: 'The path was made.',
        location: await page.path({ points: call.points, signal }),
      };
  }
}

/** `browser_pointer`: hover, scroll, wheel, drag and a path of the mouse, by element or by point. */
export function createBrowserPointerTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_pointer',
    description: INPUT_DESCRIPTIONS.pointer,
    inputSchema: z.strictObject({
      action: z.enum(['hover', 'scroll', 'wheel', 'drag', 'path']).describe(BROWSER_PROMPTS.action),
      ref: refField.optional().describe(BROWSER_PROMPTS.ref),
      x: xField.optional().describe(BROWSER_PROMPTS.x),
      y: yField.optional().describe(BROWSER_PROMPTS.y),
      direction: directionField.optional().describe(BROWSER_PROMPTS.direction),
      pixels: z
        .number()
        .int()
        .min(1)
        .max(MAX_SCROLL_PIXELS)
        .optional()
        .describe(BROWSER_PROMPTS.pixels),
      to_ref: refField.optional().describe(BROWSER_PROMPTS.toRef),
      to_x: xField.optional().describe(BROWSER_PROMPTS.toX),
      to_y: yField.optional().describe(BROWSER_PROMPTS.toY),
      dx: deltaField.optional().describe(BROWSER_PROMPTS.dx),
      dy: deltaField.optional().describe(BROWSER_PROMPTS.dy),
      points: z
        .array(z.strictObject({ x: xField, y: yField }))
        .min(2)
        .max(MAX_PATH_POINTS)
        .optional()
        .describe(BROWSER_PROMPTS.points),
    }),
    execute: async ({ input, signal, context }) => {
      const call = pointerCallOf(input);

      if (call === null) {
        throw new ToolCallError({ reason: 'invalid_input', message: ACTION_INPUT_MESSAGE });
      }

      const { done, location } = await runBrowserAction({
        services,
        tool: 'browser_pointer',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => perform({ page, call, signal }),
      });

      return describeAction({ done, location });
    },
  });
}
