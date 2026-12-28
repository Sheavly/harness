import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { runBrowserAction } from './browser-action.helper.js';
import { HISTORY_DONE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, INPUT_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';

/** `browser_history`: back, forward or reload, each held to the guard and to what the page may reach. */
export function createBrowserHistoryTools(services: BrowserToolsServices) {
  return [
    defineTool({
      name: 'browser_history',
      description: INPUT_DESCRIPTIONS.history,
      inputSchema: z.strictObject({
        action: z.enum(['back', 'forward', 'reload']).describe(BROWSER_PROMPTS.action),
      }),
      execute: async ({ input, signal, context }) => {
        const location = await runBrowserAction({
          services,
          tool: 'browser_history',
          execution: { signal, context },
          needsBrowser: true,
          run: (page) => page.history({ move: input.action, signal }),
        });

        return describeAction({ done: HISTORY_DONE[input.action], location });
      },
    }),
  ];
}
