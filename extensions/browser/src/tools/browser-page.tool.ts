import { createReadTool, createVisitTool } from './browser-tool-kinds.helper.js';
import {
  BROWSER_PROMPTS,
  extractTextDescription,
  snapshotDescription,
} from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';

/**
 * The tools that go to a page and read it: `browser_open` (starts the browser, visits a page),
 * `browser_navigate` (visits another), `browser_snapshot` (the accessibility tree, with a
 * reference for each element to act on) and `browser_extract_text` (the visible text).
 */
export function createBrowserPageTools(services: BrowserToolsServices) {
  const { maxPageBytes } = services.settings;

  return [
    createVisitTool({
      services,
      name: 'browser_open',
      description: BROWSER_PROMPTS.open,
      needsBrowser: false,
    }),
    createVisitTool({
      services,
      name: 'browser_navigate',
      description: BROWSER_PROMPTS.navigate,
      needsBrowser: true,
    }),
    createReadTool({
      services,
      name: 'browser_snapshot',
      description: snapshotDescription(maxPageBytes),
      read: ({ page, maxBytes, signal }) => page.snapshot({ maxBytes, signal }),
    }),
    createReadTool({
      services,
      name: 'browser_extract_text',
      description: extractTextDescription(maxPageBytes),
      read: ({ page, maxBytes, signal }) => page.text({ maxBytes, signal }),
    }),
  ];
}
