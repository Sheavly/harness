import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { BrowserToolName } from '../approval/origin-approvals.types.js';
import type { DriverPage } from '../driver/browser-driver.types.js';
import { readPage, visitPage } from './browser-action.helper.js';
import { MAX_URL_INPUT } from './browser-tools.constants.js';
import { BROWSER_PROMPTS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';

/** A tool that visits an address: `browser_open` and `browser_navigate` differ in the browser they need. */
export function createVisitTool(params: {
  services: BrowserToolsServices;
  name: Extract<BrowserToolName, 'browser_open' | 'browser_navigate'>;
  description: string;
  needsBrowser: boolean;
}) {
  const { services, name, description, needsBrowser } = params;

  return defineTool({
    name,
    description,
    inputSchema: z.strictObject({
      url: z.string().min(1).max(MAX_URL_INPUT).describe(BROWSER_PROMPTS.url),
    }),
    execute: async ({ input, signal, context }) => {
      const location = await visitPage({
        services,
        needsBrowser,
        tool: name,
        execution: { signal, context },
        url: input.url,
      });

      return describeAction({ done: 'The page is open.', location });
    },
  });
}

/** A tool that reads the open page as text, which is cut to the limit and fenced as data. */
export function createReadTool(params: {
  services: BrowserToolsServices;
  name: Extract<BrowserToolName, 'browser_snapshot' | 'browser_extract_text'>;
  description: string;
  read: (params: { page: DriverPage; maxBytes: number; signal: AbortSignal }) => Promise<string>;
}) {
  const { services, name, description, read } = params;

  return defineTool({
    name,
    description,
    inputSchema: z.strictObject({}),
    execute: ({ signal, context }) =>
      readPage({
        services,
        tool: name,
        execution: { signal, context },
        read: ({ page, maxBytes }) => read({ page, maxBytes, signal }),
      }),
  });
}
