import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ELEMENT_REF_PATTERN, MAX_OPTION_TEXT } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import {
  KEY_REFUSED_MESSAGE,
  MAX_KEY_LENGTH,
  SELECT_CHOICE_MESSAGE,
} from './browser-tools.constants.js';
import { BROWSER_PROMPTS, KEY_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { mayPressKey } from './key-allow-list.utils.js';

const refSchema = z.string().regex(ELEMENT_REF_PATTERN).describe(BROWSER_PROMPTS.ref);

/** `browser_press`: a key or a chord from the allow-list; anything else is refused unpressed. */
function createPressTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_press',
    description: KEY_DESCRIPTIONS.press,
    inputSchema: z.strictObject({
      key: z.string().min(1).max(MAX_KEY_LENGTH).describe(BROWSER_PROMPTS.key),
    }),
    execute: async ({ input, signal, context }) => {
      if (!mayPressKey(input.key)) {
        throw new ToolCallError({ reason: 'forbidden', message: KEY_REFUSED_MESSAGE });
      }

      const location = await runBrowserAction({
        services,
        tool: 'browser_press',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.press({ key: input.key, signal }),
      });

      return describeAction({ done: 'Pressed.', location });
    },
  });
}

/** `browser_select`: an option of a native select, by its value or its label. */
function createSelectTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_select',
    description: KEY_DESCRIPTIONS.select,
    inputSchema: z.strictObject({
      ref: refSchema,
      value: z.string().max(MAX_OPTION_TEXT).optional().describe(BROWSER_PROMPTS.optionValue),
      label: z.string().max(MAX_OPTION_TEXT).optional().describe(BROWSER_PROMPTS.optionLabel),
    }),
    execute: async ({ input, signal, context }) => {
      const { value, label } = input;

      if ((value === undefined) === (label === undefined)) {
        throw new ToolCallError({ reason: 'invalid_input', message: SELECT_CHOICE_MESSAGE });
      }

      const choice = value === undefined ? { label: label ?? '' } : { value };
      const location = await runBrowserAction({
        services,
        tool: 'browser_select',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.select({ ref: input.ref, choice, signal }),
      });

      return describeAction({ done: 'The option is chosen.', location });
    },
  });
}

/** The tools that use the keyboard and pick options: press and select. */
export function createBrowserKeyTools(services: BrowserToolsServices) {
  return [createPressTool(services), createSelectTool(services)];
}
