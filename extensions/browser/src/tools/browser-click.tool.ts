import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { MAX_HOLD_MS } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { TARGET_MESSAGE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, INPUT_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { refField, xField, yField } from './input-schemas.validator.js';
import { targetOf } from './target-input.utils.js';

/** `browser_click`: a click of an element or of a point: any button, one to three times, held, with Shift. */
export function createBrowserClickTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_click',
    description: INPUT_DESCRIPTIONS.click,
    inputSchema: z.strictObject({
      ref: refField.optional().describe(BROWSER_PROMPTS.ref),
      x: xField.optional().describe(BROWSER_PROMPTS.x),
      y: yField.optional().describe(BROWSER_PROMPTS.y),
      button: z.enum(['left', 'right', 'middle']).optional().describe(BROWSER_PROMPTS.button),
      clicks: z.number().int().min(1).max(3).optional().describe(BROWSER_PROMPTS.clicks),
      hold_ms: z.number().int().min(0).max(MAX_HOLD_MS).optional().describe(BROWSER_PROMPTS.holdMs),
      shift: z.boolean().optional().describe(BROWSER_PROMPTS.shift),
    }),
    execute: async ({ input, signal, context }) => {
      const target = targetOf(input);

      if (target === null) {
        throw new ToolCallError({ reason: 'invalid_input', message: TARGET_MESSAGE });
      }

      const options = {
        button: input.button ?? 'left',
        clicks: input.clicks === 2 || input.clicks === 3 ? input.clicks : 1,
        holdMs: input.hold_ms ?? 0,
        shift: input.shift ?? false,
      } as const;
      const location = await runBrowserAction({
        services,
        tool: 'browser_click',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.click({ target, options, signal }),
      });

      return describeAction({ done: 'Clicked.', location });
    },
  });
}
