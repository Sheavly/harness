import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { runBrowserAction } from './browser-action.helper.js';
import { CONSOLE_DESCRIPTION } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { bodyOf, describePage } from './browser-tools.utils.js';
import { consoleText } from './console-lines.utils.js';

/**
 * `browser_console`: what the page logged, threw and failed to load since the last read. All of
 * it is page content, so it is cleaned as page text is (hidden and control characters removed, tags
 * swapped), cut to the limit and given behind the notice that it is data.
 */
export function createBrowserConsoleTool(services: BrowserToolsServices) {
  const { maxPageBytes } = services.settings;

  return defineTool({
    name: 'browser_console',
    description: CONSOLE_DESCRIPTION,
    inputSchema: z.strictObject({}),
    execute: ({ signal, context }) =>
      runBrowserAction({
        services,
        tool: 'browser_console',
        execution: { signal, context },
        needsBrowser: true,
        run: async (page) => {
          const { text, cut } = bodyOf({
            raw: consoleText(await page.takeConsole()),
            maxBytes: maxPageBytes,
          });

          return describePage({
            body: text,
            cut,
            maxBytes: maxPageBytes,
            location: await page.location(),
          });
        },
      }),
  });
}
