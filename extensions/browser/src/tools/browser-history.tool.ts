import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { BrowserToolName } from '../approval/origin-approvals.types.js';
import { runBrowserAction } from './browser-action.helper.js';
import { HISTORY_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';

/** One tool that moves through the history of the page, or loads it again. */
function createHistoryTool(params: {
  services: BrowserToolsServices;
  name: Extract<BrowserToolName, 'browser_back' | 'browser_forward' | 'browser_reload'>;
  move: 'back' | 'forward' | 'reload';
  description: string;
  done: string;
}) {
  const { services, name, move } = params;

  return defineTool({
    name,
    description: params.description,
    inputSchema: z.strictObject({}),
    execute: async ({ signal, context }) => {
      const location = await runBrowserAction({
        services,
        tool: name,
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.history({ move, signal }),
      });

      return describeAction({ done: params.done, location });
    },
  });
}

/** The tools that move through history: back, forward and reload. */
export function createBrowserHistoryTools(services: BrowserToolsServices) {
  return [
    createHistoryTool({
      services,
      name: 'browser_back',
      move: 'back',
      description: HISTORY_DESCRIPTIONS.back,
      done: 'Went back one page.',
    }),
    createHistoryTool({
      services,
      name: 'browser_forward',
      move: 'forward',
      description: HISTORY_DESCRIPTIONS.forward,
      done: 'Went forward one page.',
    }),
    createHistoryTool({
      services,
      name: 'browser_reload',
      move: 'reload',
      description: HISTORY_DESCRIPTIONS.reload,
      done: 'The page is loaded again.',
    }),
  ];
}
