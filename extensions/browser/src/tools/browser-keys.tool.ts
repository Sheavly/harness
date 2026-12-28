import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { MAX_KEY_DELAY_MS, MAX_OPTION_TEXT } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import {
  ACTION_INPUT_MESSAGE,
  KEY_REFUSED_MESSAGE,
  MAX_KEY_LENGTH,
  MAX_TYPED_CHARACTERS,
  MAX_TYPING_MS,
  SELECT_CHOICE_MESSAGE,
  TYPING_TIME_MESSAGE,
} from './browser-tools.constants.js';
import { BROWSER_PROMPTS, INPUT_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { refField } from './input-schemas.validator.js';
import { mayHoldKey, mayPressKey } from './key-allow-list.utils.js';

type KeyboardInput = {
  action: 'press' | 'down' | 'up' | 'type';
  key?: string | undefined;
  text?: string | undefined;
  delay_ms?: number | undefined;
};

/** What the page is asked to do for a call: a chord, a key held or let go, or a text typed. */
type KeyboardCall =
  | { kind: 'press'; key: string }
  | { kind: 'hold'; action: 'down' | 'up'; key: string }
  | { kind: 'type'; text: string; delayMs: number };

/**
 * The call a keyboard input makes. A key or a chord is put to the allow-list first (a refused key
 * is a `forbidden` call, said once, and nothing is pressed), a held key to the narrower one;
 * an input that does not fit its action is `invalid_input`.
 */
function keyboardCallOf(input: KeyboardInput): KeyboardCall {
  const { action, key, text } = input;

  if (action === 'type') {
    if (text === undefined || key !== undefined) {
      throw new ToolCallError({ reason: 'invalid_input', message: ACTION_INPUT_MESSAGE });
    }

    const delayMs = input.delay_ms ?? 0;

    if (Array.from(text).length * delayMs > MAX_TYPING_MS) {
      throw new ToolCallError({ reason: 'invalid_input', message: TYPING_TIME_MESSAGE });
    }

    return { kind: 'type', text, delayMs };
  }

  // A key is pressed or held, never typed: no text goes with it, and no delay between keys.
  if (key === undefined || text !== undefined || input.delay_ms !== undefined) {
    throw new ToolCallError({ reason: 'invalid_input', message: ACTION_INPUT_MESSAGE });
  }

  if (!(action === 'press' ? mayPressKey(key) : mayHoldKey(key))) {
    throw new ToolCallError({ reason: 'forbidden', message: KEY_REFUSED_MESSAGE });
  }

  return action === 'press' ? { kind: 'press', key } : { kind: 'hold', action, key };
}

/** `browser_keyboard`: a key or a chord, a key held and let go, a text typed key by key. */
function createBrowserKeyboardTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_keyboard',
    description: INPUT_DESCRIPTIONS.keyboard,
    inputSchema: z.strictObject({
      action: z.enum(['press', 'down', 'up', 'type']).describe(BROWSER_PROMPTS.action),
      key: z.string().min(1).max(MAX_KEY_LENGTH).optional().describe(BROWSER_PROMPTS.key),
      text: z
        .string()
        .min(1)
        .max(MAX_TYPED_CHARACTERS)
        .optional()
        .describe(BROWSER_PROMPTS.keyText),
      delay_ms: z
        .number()
        .int()
        .min(0)
        .max(MAX_KEY_DELAY_MS)
        .optional()
        .describe(BROWSER_PROMPTS.delayMs),
    }),
    execute: async ({ input, signal, context }) => {
      const call = keyboardCallOf(input);
      const location = await runBrowserAction({
        services,
        tool: 'browser_keyboard',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => {
          if (call.kind === 'press') {
            return page.press({ key: call.key, signal });
          }

          const stroke =
            call.kind === 'type'
              ? ({ action: 'type', text: call.text, delayMs: call.delayMs } as const)
              : ({ action: call.action, key: call.key } as const);

          return page.key({ stroke, signal });
        },
      });

      return describeAction({ done: 'Done.', location });
    },
  });
}

/** `browser_select`: an option of a native select, by its value or its label. */
function createBrowserSelectTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_select',
    description: INPUT_DESCRIPTIONS.select,
    inputSchema: z.strictObject({
      ref: refField.describe(BROWSER_PROMPTS.ref),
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

/** The tools of the keyboard and of options: the keyboard and the select. */
export function createBrowserKeyTools(services: BrowserToolsServices) {
  return [createBrowserKeyboardTool(services), createBrowserSelectTool(services)];
}
